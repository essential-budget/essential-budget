//! Production resource preparation beneath the private fallback account parent.
use crate::{
    local_libpq_library::LocalDatabaseResources,
    local_storage::LocalStorageLock,
    windows_file_identity::file_identity,
    windows_resource_files::{publish, ResourceFiles, ResourceOpen, INVALID, UNAVAILABLE},
    windows_resource_tree::{cancellation, ResourceTree},
};
use essential_budget_native::{
    resource_plan, windows_resource_layout, ResourcePlan, WindowsResourceLayout,
    WindowsResourceStage, MAX_RESOURCE_STAGE_BYTES, POSTGRES_RESOURCE_POLICY,
};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::AtomicBool;

const JOURNAL: &str = "resource-stage.json";
const PENDING: &str = "resource-stage.pending";
const LAYOUT_ID: &str = "00000000-0000-4000-8000-000000000001";

/// Fixed checkpoint observations contain no paths, identities or resource bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResourceCheckpoint {
    RecordPending,
    Reserved,
    Empty,
    Bound,
    File,
    Verified,
    Published,
}

/// Every resource file denies concurrent writes/deletion, and every directory
/// remains pinned. This owner never deletes a generation or modifies a database.
pub struct WindowsPreparedResources {
    tree: ResourceTree,
    manifest: String,
}

impl WindowsPreparedResources {
    pub fn resources(&self) -> LocalDatabaseResources<'_> {
        LocalDatabaseResources {
            root: &self.tree.path,
            target: "x86_64-pc-windows-msvc",
            manifest_sha256: &self.manifest,
        }
    }

    pub fn prepare(
        lease: &LocalStorageLock,
        packaged: LocalDatabaseResources<'_>,
        cancelled: &AtomicBool,
    ) -> Result<Self, &'static str> {
        Self::prepare_with(lease, packaged, cancelled, |_, _| Ok(()))
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_prepare(
        lease: &LocalStorageLock,
        packaged: LocalDatabaseResources<'_>,
        cancelled: &AtomicBool,
        observe: impl FnMut(ResourceCheckpoint, usize) -> Result<(), &'static str>,
    ) -> Result<Self, &'static str> {
        Self::prepare_with(lease, packaged, cancelled, observe)
    }

    fn prepare_with(
        lease: &LocalStorageLock,
        packaged: LocalDatabaseResources<'_>,
        cancelled: &AtomicBool,
        mut observe: impl FnMut(ResourceCheckpoint, usize) -> Result<(), &'static str>,
    ) -> Result<Self, &'static str> {
        cancellation(cancelled)?;
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, packaged.target)?;
        let initial = layout(lease, packaged.manifest_sha256, LAYOUT_ID, &plan)?;
        let fs = ResourceFiles::new()?;
        let parents = lease.resource_parent_chain()?;
        let parent = parents.last().ok_or(INVALID)?;
        let mut journal = read_record(&fs, parent, JOURNAL)?;
        if let Some(pending) = read_record(&fs, parent, PENDING)? {
            recover_pending(
                &fs,
                parent,
                lease,
                &plan,
                packaged.manifest_sha256,
                journal.as_ref(),
                &pending,
            )?;
            journal = Some(pending);
        }
        if journal
            .as_ref()
            .is_some_and(|record| record.manifest_sha256() != packaged.manifest_sha256)
        {
            return Err(INVALID);
        }
        if let Some(root) = fs.child(parent, leaf(&initial.generation)?, ResourceOpen::Directory)? {
            let identity = file_identity(&root)?;
            let tree = generation(
                &fs,
                lease,
                root,
                &initial,
                &plan,
                packaged.manifest_sha256,
                cancelled,
            )?;
            if let Some(record) = &journal {
                let paths = layout(lease, packaged.manifest_sha256, record.stage(), &plan)?;
                if record.directory() != Some(identity)
                    || fs
                        .child(parent, leaf(&paths.staging)?, ResourceOpen::Directory)?
                        .is_some()
                {
                    return Err(INVALID);
                }
                clear_record(&fs, parent, lease, record)?;
            }
            return Ok(Self {
                tree,
                manifest: packaged.manifest_sha256.into(),
            });
        }

        // Verify and pin the package before creating any copy intent. An existing
        // verified generation can be reopened without touching the package source.
        let source = ResourceTree::open(
            &fs,
            packaged.root.into(),
            fs.source_chain(packaged.root)?,
            &plan,
            false,
            cancelled,
        )?;
        source.verify(&plan, packaged.manifest_sha256)?;
        let inventory = source.inventory(&plan, packaged.manifest_sha256)?;
        let mut record = match journal {
            Some(record) => record,
            None => {
                let mut random = [0; 32];
                crate::local_secrets::fill_random(&mut random).map_err(|_| UNAVAILABLE)?;
                let mut nonce = [0; 16];
                nonce.copy_from_slice(&random[..16]);
                let record = WindowsResourceStage::from_random(nonce, packaged.manifest_sha256)?;
                persist_record(&fs, parent, lease, &record, false, &mut observe)?;
                observe(ResourceCheckpoint::Reserved, 0)?;
                record
            }
        };
        cancellation(cancelled)?;
        let paths = layout(lease, packaged.manifest_sha256, record.stage(), &plan)?;
        let root = stage_directory(&fs, parent, &paths, &record)?;
        if record.directory().is_none() {
            require_empty(&paths.staging)?;
            observe(ResourceCheckpoint::Empty, 0)?;
            fs.private(&root, true)?;
            require_empty(&paths.staging)?;
            record = record.bind(file_identity(&root)?)?;
            persist_record(&fs, parent, lease, &record, true, &mut observe)?;
            observe(ResourceCheckpoint::Bound, 0)?;
        }
        if record.directory() != Some(file_identity(&root)?) {
            return Err(INVALID);
        }
        let mut chain = lease.resource_parent_chain()?;
        chain.push(root);
        let mut staged =
            ResourceTree::open(&fs, (&paths.staging).into(), chain, &plan, true, cancelled)?;
        staged.fill(&fs, &source, &plan, &inventory, cancelled, |count| {
            observe(ResourceCheckpoint::File, count)
        })?;
        staged.verify(&plan, packaged.manifest_sha256)?;
        observe(ResourceCheckpoint::Verified, inventory.len())?;
        cancellation(cancelled)?;
        // Release child and root pins only after full verification, while the
        // protected account parent and installation coordination remain held.
        drop(staged);
        publish(
            Path::new(&paths.staging),
            Path::new(&paths.generation),
            false,
        )?;
        observe(ResourceCheckpoint::Published, inventory.len())?;
        cancellation(cancelled)?;
        let root = fs
            .child(parent, leaf(&paths.generation)?, ResourceOpen::Directory)?
            .ok_or(INVALID)?;
        if record.directory() != Some(file_identity(&root)?) {
            return Err(INVALID);
        }
        let tree = generation(
            &fs,
            lease,
            root,
            &paths,
            &plan,
            packaged.manifest_sha256,
            cancelled,
        )?;
        clear_record(&fs, parent, lease, &record)?;
        Ok(Self {
            tree,
            manifest: packaged.manifest_sha256.into(),
        })
    }
}

fn layout(
    lease: &LocalStorageLock,
    digest: &str,
    stage: &str,
    plan: &ResourcePlan,
) -> Result<WindowsResourceLayout, &'static str> {
    windows_resource_layout(
        lease.directory().to_str().ok_or(INVALID)?,
        digest,
        stage,
        plan,
    )
}

fn leaf(path: &str) -> Result<&OsStr, &'static str> {
    Path::new(path).file_name().ok_or(INVALID)
}

fn record_path(lease: &LocalStorageLock, name: &str) -> Result<std::path::PathBuf, &'static str> {
    Ok(lease.directory().parent().ok_or(INVALID)?.join(name))
}

fn require_empty(path: &str) -> Result<(), &'static str> {
    if fs::read_dir(path)
        .map_err(|_| UNAVAILABLE)?
        .next()
        .is_some()
    {
        return Err(INVALID);
    }
    Ok(())
}

fn stage_directory(
    fs: &ResourceFiles,
    parent: &File,
    paths: &WindowsResourceLayout,
    record: &WindowsResourceStage,
) -> Result<File, &'static str> {
    let root = match fs.child(parent, leaf(&paths.staging)?, ResourceOpen::Directory)? {
        Some(root) => root,
        None if record.directory().is_none() => fs
            .child(parent, leaf(&paths.staging)?, ResourceOpen::NewDirectory)?
            .ok_or(INVALID)?,
        None => return Err(INVALID),
    };
    fs.private(&root, true)?;
    Ok(root)
}

fn generation(
    fs: &ResourceFiles,
    lease: &LocalStorageLock,
    root: File,
    paths: &WindowsResourceLayout,
    plan: &ResourcePlan,
    digest: &str,
    cancelled: &AtomicBool,
) -> Result<ResourceTree, &'static str> {
    let mut chain = lease.resource_parent_chain()?;
    chain.push(root);
    let tree = ResourceTree::open(fs, (&paths.generation).into(), chain, plan, true, cancelled)?;
    tree.verify(plan, digest)?;
    cancellation(cancelled)?;
    Ok(tree)
}

fn read_record(
    fs: &ResourceFiles,
    parent: &File,
    name: &str,
) -> Result<Option<WindowsResourceStage>, &'static str> {
    let Some(file) = fs.child(parent, OsStr::new(name), ResourceOpen::File)? else {
        return Ok(None);
    };
    fs.private(&file, false)?;
    let mut payload = Vec::new();
    file.take(MAX_RESOURCE_STAGE_BYTES as u64 + 1)
        .read_to_end(&mut payload)
        .map_err(|_| UNAVAILABLE)?;
    WindowsResourceStage::parse(&payload).map(Some)
}

fn persist_record(
    fs: &ResourceFiles,
    parent: &File,
    lease: &LocalStorageLock,
    record: &WindowsResourceStage,
    replace: bool,
    observe: &mut impl FnMut(ResourceCheckpoint, usize) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    let mut pending = fs
        .child(parent, OsStr::new(PENDING), ResourceOpen::NewFile)?
        .ok_or(INVALID)?;
    fs.private(&pending, false)?;
    pending
        .write_all(&record.encode())
        .map_err(|_| UNAVAILABLE)?;
    pending.sync_all().map_err(|_| UNAVAILABLE)?;
    pending.seek(SeekFrom::Start(0)).map_err(|_| UNAVAILABLE)?;
    let mut payload = Vec::new();
    (&pending)
        .take(MAX_RESOURCE_STAGE_BYTES as u64 + 1)
        .read_to_end(&mut payload)
        .map_err(|_| UNAVAILABLE)?;
    if WindowsResourceStage::parse(&payload)? != *record {
        return Err(INVALID);
    }
    drop(pending);
    observe(ResourceCheckpoint::RecordPending, usize::from(replace))?;
    publish(
        &record_path(lease, PENDING)?,
        &record_path(lease, JOURNAL)?,
        replace,
    )
}

fn recover_pending(
    fs: &ResourceFiles,
    parent: &File,
    lease: &LocalStorageLock,
    plan: &ResourcePlan,
    digest: &str,
    previous: Option<&WindowsResourceStage>,
    pending: &WindowsResourceStage,
) -> Result<(), &'static str> {
    if pending.manifest_sha256() != digest {
        return Err(INVALID);
    }
    let paths = layout(lease, digest, pending.stage(), plan)?;
    match previous {
        None => {
            if pending.directory().is_some()
                || fs
                    .child(parent, leaf(&paths.staging)?, ResourceOpen::Directory)?
                    .is_some()
            {
                return Err(INVALID);
            }
        }
        Some(previous) => {
            let identity = pending.directory().ok_or(INVALID)?;
            if previous.bind(identity)? != *pending {
                return Err(INVALID);
            }
            let root = fs
                .child(parent, leaf(&paths.staging)?, ResourceOpen::Directory)?
                .ok_or(INVALID)?;
            fs.private(&root, true)?;
            if file_identity(&root)? != identity {
                return Err(INVALID);
            }
            require_empty(&paths.staging)?;
        }
    }
    publish(
        &record_path(lease, PENDING)?,
        &record_path(lease, JOURNAL)?,
        previous.is_some(),
    )
}

fn clear_record(
    fs: &ResourceFiles,
    parent: &File,
    lease: &LocalStorageLock,
    expected: &WindowsResourceStage,
) -> Result<(), &'static str> {
    if read_record(fs, parent, JOURNAL)?.as_ref() != Some(expected)
        || fs
            .child(parent, OsStr::new(PENDING), ResourceOpen::File)?
            .is_some()
    {
        return Err(INVALID);
    }
    fs::remove_file(record_path(lease, JOURNAL)?).map_err(|_| UNAVAILABLE)
}
