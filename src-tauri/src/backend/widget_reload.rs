#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
    use std::sync::OnceLock;

    type Reload = unsafe extern "C" fn();
    const RTLD_NOW: c_int = 2;
    const RTLD_LOCAL: c_int = 4;

    extern "C" {
        fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
        fn dlclose(handle: *mut c_void) -> c_int;
    }

    fn load(path: &Path) -> Option<Reload> {
        let path = CString::new(path.as_os_str().as_bytes()).ok()?;
        // SAFETY: Both names are NUL-terminated. The Swift @_cdecl export uses this
        // exact C signature. A successful handle stays open for the process lifetime.
        unsafe {
            let handle = dlopen(path.as_ptr(), RTLD_NOW | RTLD_LOCAL);
            if handle.is_null() {
                return None;
            }
            let symbol = dlsym(handle, c"agents_office_reload_widgets".as_ptr());
            if symbol.is_null() {
                dlclose(handle);
                return None;
            }
            Some(std::mem::transmute::<*mut c_void, Reload>(symbol))
        }
    }

    pub fn reload_widgets() -> bool {
        static RELOAD: OnceLock<Option<Reload>> = OnceLock::new();
        let reload = RELOAD.get_or_init(|| {
            let executable = std::env::current_exe().ok()?;
            let contents = executable.parent()?.parent()?;
            let library = contents.join("Frameworks/libAgentsOfficeWidgetReload.dylib");
            if library.is_file() {
                let reload = load(&library);
                if reload.is_none() {
                    eprintln!(
                        "Failed to load WidgetKit reload bridge: {}",
                        library.display()
                    );
                }
                reload
            } else {
                None
            }
        });
        if let Some(reload) = reload {
            // SAFETY: load resolved the C entry point and kept the library loaded.
            unsafe { reload() };
            return true;
        }
        false
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        #[ignore = "requires bun run build:widget"]
        fn loads_and_calls_widget_bridge() {
            let library = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../widget/build/libAgentsOfficeWidgetReload.dylib");
            let reload = load(&library).expect("could not load the Swift WidgetKit entry point");
            // SAFETY: This is the C entry point from the locally built bridge.
            unsafe { reload() };
        }
    }
}

#[cfg(target_os = "macos")]
pub use macos::reload_widgets;

#[cfg(not(target_os = "macos"))]
pub fn reload_widgets() -> bool {
    false
}
