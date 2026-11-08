//! Restricted initialization jobs. This owner always cancels its descendants.
use crate::{
    local_environment::LocalEnvironment, local_libpq_library::LocalDatabaseResources,
    windows_child_process::WindowsChildProcess,
};
use essential_budget_native::{resource_plan, POSTGRES_RESOURCE_POLICY};

pub struct WindowsInitializationProcess {
    child: WindowsChildProcess,
}

impl WindowsInitializationProcess {
    pub fn version(
        resources: LocalDatabaseResources<'_>,
        environment: &LocalEnvironment,
    ) -> Result<Self, &'static str> {
        Self::initialize(
            resources,
            &["--version".encode_utf16().collect()],
            environment,
        )
    }

    pub(crate) fn initialize(
        resources: LocalDatabaseResources<'_>,
        arguments: &[Vec<u16>],
        environment: &LocalEnvironment,
    ) -> Result<Self, &'static str> {
        let plan = resource_plan(POSTGRES_RESOURCE_POLICY, resources.target)?;
        crate::database_resources::verify_bundle(resources.root, &plan, resources.manifest_sha256)?;
        Ok(Self {
            child: WindowsChildProcess::spawn(
                &resources.root.join("bin/initdb.exe"),
                arguments,
                environment,
                None,
                None,
            )?,
        })
    }

    #[cfg(feature = "runtime-probe")]
    pub fn fixture_spawn(
        application: &std::path::Path,
        arguments: &[Vec<u16>],
        environment: &LocalEnvironment,
        checkpoint: Option<fn(u32)>,
    ) -> Result<Self, &'static str> {
        Ok(Self {
            child: WindowsChildProcess::spawn(
                application,
                arguments,
                environment,
                None,
                checkpoint,
            )?,
        })
    }

    pub fn pid(&self) -> u32 {
        self.child.pid()
    }
    pub fn try_wait(&self) -> Result<Option<u32>, &'static str> {
        self.child.try_wait()
    }
    pub fn cancel(&self) -> Result<(), &'static str> {
        self.child.cancel()
    }
}
