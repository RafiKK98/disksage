use std::io;
use std::path::Path;

#[cfg(unix)]
pub(crate) fn create_directory_link(link: &Path, target: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(windows)]
pub(crate) fn create_directory_link(link: &Path, target: &Path) -> io::Result<()> {
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .status()?;

    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("could not create directory junction"))
    }
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn create_directory_link(_link: &Path, _target: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "directory links are not supported",
    ))
}

#[cfg(unix)]
pub(crate) fn remove_directory_link(link: &Path) -> io::Result<()> {
    std::fs::remove_file(link)
}

#[cfg(windows)]
pub(crate) fn remove_directory_link(link: &Path) -> io::Result<()> {
    std::fs::remove_dir(link)
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn remove_directory_link(_link: &Path) -> io::Result<()> {
    Ok(())
}
