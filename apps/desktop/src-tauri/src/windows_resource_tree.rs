//! Pinned exact resource trees and bounded resource-only copying.
use crate::{
    database_resources::verify_bundle,
    windows_resource_files::{ResourceFiles, ResourceOpen, INVALID, UNAVAILABLE},
};
use essential_budget_native::{resource_manifest, ResourceFile, ResourcePlan};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

pub(crate) const CANCELLED: &str = "Windows resource preparation cancelled";

pub(crate) fn cancellation(cancelled: &AtomicBool) -> Result<(), &'static str> {
    if cancelled.load(Ordering::Acquire) {
        Err(CANCELLED)
    } else {
        Ok(())
    }
}

pub(crate) struct ResourceTree {
    pub(crate) path: PathBuf,
    _parents: Vec<File>,
    pub(crate) directories: BTreeMap<String, File>,
    files: BTreeMap<String, File>,
}

impl ResourceTree {
    pub(crate) fn open(
        fs: &ResourceFiles,
        path: PathBuf,
        mut chain: Vec<File>,
        plan: &ResourcePlan,
        private: bool,
        cancelled: &AtomicBool,
    ) -> Result<Self, &'static str> {
        let root = chain.pop().ok_or(INVALID)?;
        ResourceFiles::metadata(&root, true)?;
        if private {
            fs.private(&root, true)?;
        }
        let mut tree = Self {
            path,
            _parents: chain,
            directories: BTreeMap::from([(String::new(), root)]),
            files: BTreeMap::new(),
        };
        // Every observed name must belong to the validated resource inventory.
        // Missing expected entries are allowed only while staging; a complete
        // consumer must subsequently verify the entire tree and trusted anchor.
        for directory in &plan.directories {
            cancellation(cancelled)?;
            if !directory.is_empty() {
                let (parent, name) = directory.rsplit_once('/').unwrap_or(("", directory));
                let Some(parent) = tree.directories.get(parent) else {
                    continue;
                };
                let Some(file) = fs.child(parent, OsStr::new(name), ResourceOpen::Directory)?
                else {
                    continue;
                };
                if private {
                    fs.private(&file, true)?;
                }
                tree.directories.insert(directory.clone(), file);
            }
            for entry in fs::read_dir(tree.path.join(directory)).map_err(|_| UNAVAILABLE)? {
                let entry = entry.map_err(|_| UNAVAILABLE)?;
                let name = entry.file_name();
                let name = name.to_str().ok_or(INVALID)?;
                let relative = if directory.is_empty() {
                    name.to_owned()
                } else {
                    format!("{directory}/{name}")
                };
                if !plan.directories.contains(&relative)
                    && !plan.paths.contains(&relative)
                    && relative != "manifest.json"
                {
                    return Err(INVALID);
                }
            }
        }
        for path in plan
            .paths
            .iter()
            .map(String::as_str)
            .chain(["manifest.json"])
        {
            cancellation(cancelled)?;
            let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
            let Some(parent) = tree.directories.get(parent) else {
                continue;
            };
            if let Some(file) = fs.child(parent, OsStr::new(name), ResourceOpen::File)? {
                if private {
                    fs.private(&file, false)?;
                }
                tree.files.insert(path.to_owned(), file);
            }
        }
        Ok(tree)
    }

    pub(crate) fn verify(&self, plan: &ResourcePlan, manifest: &str) -> Result<(), &'static str> {
        if self.directories.len() != plan.directories.len()
            || self.files.len() != plan.paths.len() + 1
        {
            return Err(INVALID);
        }
        // All files remain open without write/delete sharing for this check and
        // their complete consumption lifetime. Source contents never execute.
        verify_bundle(&self.path, plan, manifest)?;
        Ok(())
    }

    pub(crate) fn inventory(
        &self,
        plan: &ResourcePlan,
        manifest: &str,
    ) -> Result<Vec<ResourceFile>, &'static str> {
        let mut file = self.files.get("manifest.json").ok_or(INVALID)?;
        file.seek(SeekFrom::Start(0)).map_err(|_| UNAVAILABLE)?;
        let mut payload = Vec::new();
        file.take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut payload)
            .map_err(|_| UNAVAILABLE)?;
        if format!("{:x}", Sha256::digest(&payload)) != manifest {
            return Err(INVALID);
        }
        let mut files =
            resource_manifest(std::str::from_utf8(&payload).map_err(|_| INVALID)?, plan)?;
        files.push(ResourceFile {
            path: "manifest.json".into(),
            bytes: payload.len() as u64,
            sha256: manifest.into(),
        });
        Ok(files)
    }

    pub(crate) fn fill(
        &mut self,
        fs: &ResourceFiles,
        source: &Self,
        plan: &ResourcePlan,
        inventory: &[ResourceFile],
        cancelled: &AtomicBool,
        mut copied: impl FnMut(usize) -> Result<(), &'static str>,
    ) -> Result<(), &'static str> {
        for directory in &plan.directories {
            cancellation(cancelled)?;
            if self.directories.contains_key(directory) {
                continue;
            }
            let (parent, name) = directory.rsplit_once('/').unwrap_or(("", directory));
            let parent = self.directories.get(parent).ok_or(INVALID)?;
            let file = fs
                .child(parent, OsStr::new(name), ResourceOpen::NewDirectory)?
                .ok_or(INVALID)?;
            fs.private(&file, true)?;
            self.directories.insert(directory.clone(), file);
        }
        for (index, expected) in inventory.iter().enumerate() {
            cancellation(cancelled)?;
            let existing = self.files.remove(&expected.path);
            let valid = match &existing {
                Some(file) => matches_file(file, expected, cancelled)?,
                None => false,
            };
            let file = if valid {
                existing.ok_or(INVALID)?
            } else {
                if let Some(file) = existing {
                    // The durable journal binds this directory, and complete
                    // preflight admitted only protected, single-link resource
                    // entries. Only this fixed expected partial file is removed.
                    fs.private(&file, false)?;
                    drop(file);
                    fs::remove_file(self.path.join(&expected.path)).map_err(|_| UNAVAILABLE)?;
                }
                let (parent, name) = expected
                    .path
                    .rsplit_once('/')
                    .unwrap_or(("", &expected.path));
                let parent = self.directories.get(parent).ok_or(INVALID)?;
                let mut output = fs
                    .child(parent, OsStr::new(name), ResourceOpen::NewFile)?
                    .ok_or(INVALID)?;
                fs.private(&output, false)?;
                copy_file(
                    source.files.get(&expected.path).ok_or(INVALID)?,
                    &mut output,
                    expected,
                    cancelled,
                )?;
                output.sync_all().map_err(|_| UNAVAILABLE)?;
                drop(output);
                let file = fs
                    .child(parent, OsStr::new(name), ResourceOpen::File)?
                    .ok_or(INVALID)?;
                fs.private(&file, false)?;
                file
            };
            self.files.insert(expected.path.clone(), file);
            copied(index + 1)?;
        }
        Ok(())
    }
}

fn matches_file(
    mut file: &File,
    expected: &ResourceFile,
    cancelled: &AtomicBool,
) -> Result<bool, &'static str> {
    if file.metadata().map_err(|_| UNAVAILABLE)?.len() != expected.bytes {
        return Ok(false);
    }
    file.seek(SeekFrom::Start(0)).map_err(|_| UNAVAILABLE)?;
    let mut digest = Sha256::new();
    let mut count = 0_u64;
    let mut buffer = [0; 64 * 1024];
    loop {
        cancellation(cancelled)?;
        let read = file.read(&mut buffer).map_err(|_| UNAVAILABLE)?;
        if read == 0 {
            break;
        }
        count += read as u64;
        if count > expected.bytes {
            return Ok(false);
        }
        digest.update(&buffer[..read]);
    }
    Ok(count == expected.bytes && format!("{:x}", digest.finalize()) == expected.sha256)
}

fn copy_file(
    mut source: &File,
    output: &mut File,
    expected: &ResourceFile,
    cancelled: &AtomicBool,
) -> Result<(), &'static str> {
    source.seek(SeekFrom::Start(0)).map_err(|_| UNAVAILABLE)?;
    let mut digest = Sha256::new();
    let mut count = 0_u64;
    let mut buffer = [0; 64 * 1024];
    loop {
        cancellation(cancelled)?;
        let read = source.read(&mut buffer).map_err(|_| UNAVAILABLE)?;
        if read == 0 {
            break;
        }
        count += read as u64;
        if count > expected.bytes {
            return Err(INVALID);
        }
        digest.update(&buffer[..read]);
        output.write_all(&buffer[..read]).map_err(|_| UNAVAILABLE)?;
    }
    essential_budget_native::verify_resource_file(
        expected,
        count,
        &format!("{:x}", digest.finalize()),
        true,
        false,
    )
}
