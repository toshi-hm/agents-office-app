use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::Path;

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

pub fn open_server_log(dir: &Path) -> io::Result<File> {
    fs::create_dir_all(dir)?;
    let path = dir.join("server.log");
    match fs::metadata(&path) {
        Ok(metadata) if metadata.len() > MAX_LOG_BYTES => {
            fs::rename(&path, dir.join("server.log.1"))?;
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    let mut options = OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn appends_at_limit_and_rotates_above_it() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let log = dir.join("server.log");
        let rotated = dir.join("server.log.1");
        let mut file = open_server_log(&dir).unwrap();
        file.set_len(MAX_LOG_BYTES).unwrap();
        file.write_all(b"x").unwrap();
        drop(file);
        assert!(!rotated.exists());

        // Exactly at the limit, opening the log keeps the current file.
        File::options()
            .write(true)
            .open(&log)
            .unwrap()
            .set_len(MAX_LOG_BYTES)
            .unwrap();
        let mut file = open_server_log(&dir).unwrap();
        file.write_all(b"previous").unwrap();
        drop(file);
        fs::write(&rotated, b"older").unwrap();

        open_server_log(&dir)
            .unwrap()
            .write_all(b"current")
            .unwrap();
        assert_eq!(fs::read(&log).unwrap(), b"current");
        assert_eq!(fs::metadata(&rotated).unwrap().len(), MAX_LOG_BYTES + 8);
        assert!(fs::read(&rotated).unwrap().ends_with(b"previous"));
        fs::remove_dir_all(dir).unwrap();
    }
}
