use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrashErrorKind {
    Unavailable,
    PermissionDenied,
    Missing,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashError {
    pub kind: TrashErrorKind,
    pub message: String,
}

impl TrashError {
    fn new(kind: TrashErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

pub trait TrashBackend: Send + Sync {
    fn move_to_trash(&self, path: &Path) -> Result<(), TrashError>;
}

#[derive(Debug, Default, Clone, Copy)]
pub struct SystemTrashBackend;

impl TrashBackend for SystemTrashBackend {
    fn move_to_trash(&self, path: &Path) -> Result<(), TrashError> {
        #[cfg(windows)]
        {
            windows_trash::move_to_trash(path)
        }
        #[cfg(not(windows))]
        {
            junkyard::discard(path).map(|_| ()).map_err(|error| {
                let kind = match &error {
                    junkyard::Error::Io { source, .. } => match source.kind() {
                        std::io::ErrorKind::PermissionDenied => TrashErrorKind::PermissionDenied,
                        std::io::ErrorKind::NotFound => TrashErrorKind::Missing,
                        _ => TrashErrorKind::Failed,
                    },
                    junkyard::Error::EmptyPath | junkyard::Error::TargetedRoot { .. } => {
                        TrashErrorKind::Unavailable
                    }
                    _ => TrashErrorKind::Failed,
                };

                TrashError::new(
                    kind,
                    format!("Could not move this file to the system trash: {error}"),
                )
            })
        }
    }
}

#[cfg(windows)]
mod windows_trash {
    use std::path::Path;

    use windows::Win32::System::Com::{
        CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance,
        CoInitializeEx, CoUninitialize, IBindCtx,
    };
    use windows::Win32::UI::Shell::{
        FOF_NO_CONNECTED_ELEMENTS, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING,
        FOFX_ADDUNDORECORD, FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FileOperation, IFileOperation,
        IFileOperationProgressSink, IShellItem, SHCreateItemFromParsingName,
    };
    use windows::core::{Error as WindowsError, PCWSTR};

    use super::{TrashError, TrashErrorKind};

    pub(super) fn move_to_trash(path: &Path) -> Result<(), TrashError> {
        let path = path.to_path_buf();
        let worker = std::thread::Builder::new()
            .name("disksage-recycle-bin".to_owned())
            .spawn(move || recycle_file(&path))
            .map_err(|error| {
                TrashError::new(
                    TrashErrorKind::Unavailable,
                    format!("Could not start the Windows trash operation: {error}"),
                )
            })?;

        worker.join().map_err(|_| {
            TrashError::new(
                TrashErrorKind::Failed,
                "The Windows trash operation stopped unexpectedly.",
            )
        })?
    }

    fn recycle_file(path: &Path) -> Result<(), TrashError> {
        let wide_path = shell_path_wide(path)?;
        let init =
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if init.is_err() {
            return Err(TrashError::new(
                TrashErrorKind::Unavailable,
                format!("Could not initialize Windows trash support: {init:?}"),
            ));
        }

        let result = recycle_file_inner(path, &wide_path);
        unsafe { CoUninitialize() };
        result
    }

    fn shell_path_wide(path: &Path) -> Result<Vec<u16>, TrashError> {
        let text = path.to_str().ok_or_else(|| {
            TrashError::new(
                TrashErrorKind::Failed,
                "The file path is not valid Unicode for the Windows shell.",
            )
        })?;
        let normalized = if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{unc}")
        } else if let Some(rest) = text.strip_prefix(r"\\?\") {
            rest.to_owned()
        } else {
            text.to_owned()
        };
        Ok(normalized.encode_utf16().chain(Some(0)).collect())
    }

    fn recycle_file_inner(path: &Path, wide_path: &[u16]) -> Result<(), TrashError> {
        let operation: IFileOperation =
            unsafe { CoCreateInstance(&FileOperation, None, CLSCTX_ALL) }
                .map_err(map_windows_error)?;
        let flags = FOFX_RECYCLEONDELETE
            | FOFX_ADDUNDORECORD
            | FOFX_EARLYFAILURE
            | FOF_NOERRORUI
            | FOF_NO_CONNECTED_ELEMENTS
            | FOF_SILENT
            | FOF_WANTNUKEWARNING;
        unsafe { operation.SetOperationFlags(flags) }.map_err(map_windows_error)?;

        let item: IShellItem = unsafe {
            SHCreateItemFromParsingName::<_, _, IShellItem>(
                PCWSTR(wide_path.as_ptr()),
                None::<&IBindCtx>,
            )
        }
        .map_err(map_windows_error)?;

        unsafe { operation.DeleteItem(&item, None::<&IFileOperationProgressSink>) }
            .map_err(map_windows_error)?;
        unsafe { operation.PerformOperations() }.map_err(map_windows_error)?;

        let aborted = unsafe { operation.GetAnyOperationsAborted() }
            .ok()
            .map(|value| value.as_bool())
            .unwrap_or(false);
        if aborted {
            return Err(TrashError::new(
                TrashErrorKind::Failed,
                format!(
                    "Windows aborted the trash operation for {}.",
                    path.display()
                ),
            ));
        }

        if std::fs::symlink_metadata(path).is_ok() {
            return Err(TrashError::new(
                TrashErrorKind::Failed,
                format!(
                    "Windows reported success but the file is still present: {}.",
                    path.display()
                ),
            ));
        }

        Ok(())
    }

    fn map_windows_error(error: WindowsError) -> TrashError {
        let kind = match error.code().0 as u32 {
            0x8007_0002 | 0x8007_0003 => TrashErrorKind::Missing,
            0x8007_0005 => TrashErrorKind::PermissionDenied,
            _ => TrashErrorKind::Failed,
        };

        TrashError::new(
            kind,
            format!("Could not move this file to the system trash: {error}"),
        )
    }
}
