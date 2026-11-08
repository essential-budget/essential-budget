//! One local, one-shot password channel for an exactly owned initialization process.
use crate::{
    local_secrets::generate_database_secret, local_storage::CurrentUser,
    windows_initialization_process::WindowsInitializationProcess,
};
use essential_budget_native::{
    password_pipe_connection, verify_password_pipe_client, DatabaseSecret, PasswordPipeConnection,
};
use std::{
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::*, Security::SECURITY_ATTRIBUTES, Storage::FileSystem::*, System::Pipes::*,
};
use zeroize::Zeroizing;
const UNAVAILABLE: &str = "Local password channel unavailable";

pub struct PasswordPipe {
    pipe: OwnedHandle,
    name: String,
    attempted: bool,
}

impl PasswordPipe {
    pub fn create() -> Result<Self, &'static str> {
        let nonce = generate_database_secret().map_err(|_| UNAVAILABLE)?;
        let name = format!(
            r"\\.\pipe\essential-budget-initialization-{}",
            nonce.as_c_str().to_str().map_err(|_| UNAVAILABLE)?
        );
        let security = CurrentUser::load()?.private_descriptor()?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: security.0,
            bInheritHandle: 0,
        };
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        // One local byte pipe, never reconnected. Each operation is synchronous
        // and nonblocking; no operation retains a caller buffer after returning.
        let pipe = unsafe {
            CreateNamedPipeW(
                wide.as_ptr(),
                PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                4096,
                0,
                0,
                &attributes,
            )
        };
        if pipe == INVALID_HANDLE_VALUE {
            return Err(UNAVAILABLE);
        }
        Ok(Self {
            pipe: unsafe { OwnedHandle::from_raw_handle(pipe) },
            name,
            attempted: false,
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_handle(&self) -> usize {
        self.pipe.as_raw_handle() as usize
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn connected_to(&self, child: &WindowsInitializationProcess) -> Result<bool, &'static str> {
        if child.try_wait()?.is_some() {
            return Err(UNAVAILABLE);
        }
        let success = unsafe { ConnectNamedPipe(self.pipe.as_raw_handle(), null_mut()) } != 0;
        let error = unsafe { GetLastError() };
        match password_pipe_connection(success, error)? {
            PasswordPipeConnection::Waiting => Ok(false),
            PasswordPipeConnection::Connected => {
                self.verify_client(child)?;
                Ok(true)
            }
        }
    }

    fn verify_client(&self, child: &WindowsInitializationProcess) -> Result<(), &'static str> {
        if child.try_wait()?.is_some() {
            return Err(UNAVAILABLE);
        }
        let mut actual = 0;
        if unsafe { GetNamedPipeClientProcessId(self.pipe.as_raw_handle(), &mut actual) } == 0 {
            return Err(UNAVAILABLE);
        }
        verify_password_pipe_client(child.pid(), actual, child.try_wait()?.is_none())
    }

    pub fn send(
        &mut self,
        child: &WindowsInitializationProcess,
        secret: &DatabaseSecret,
    ) -> Result<(), &'static str> {
        if self.attempted {
            return Err(UNAVAILABLE);
        }
        // Refusal and partial writes are terminal, too. Never retry secret output.
        self.attempted = true;
        self.verify_client(child)?;
        let mut line = Zeroizing::new(secret.as_c_str().to_bytes().to_vec());
        line.push(b'\n');
        let mut written = 0;
        // The fresh empty 4 KiB buffer receives one 65-byte record. A short
        // nonblocking write is a failure; no retry can duplicate secret bytes.
        if unsafe {
            WriteFile(
                self.pipe.as_raw_handle(),
                line.as_ptr(),
                line.len() as u32,
                &mut written,
                null_mut(),
            )
        } == 0
            || written as usize != line.len()
        {
            return Err(UNAVAILABLE);
        }
        Ok(())
    }
}

impl Drop for PasswordPipe {
    fn drop(&mut self) {
        // Never flush: draining a client can wait indefinitely. Successful
        // initialization retains this owner until the exact initdb child exits.
        unsafe { DisconnectNamedPipe(self.pipe.as_raw_handle()) };
    }
}
