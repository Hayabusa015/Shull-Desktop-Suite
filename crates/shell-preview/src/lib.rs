//! The thumbnail Windows Explorer shows for a file, from the Shell's thumbnail handlers (Word,
//! PowerPoint, Excel, PDF readers…), as a BMP image. Read-only: the file is opened by the handler
//! for reading and nothing is written. On other systems, and whenever no handler can draw the file,
//! the answer is `None` and the app falls back to other previews.

/// A thumbnail about `size` pixels on its longer side, as BMP bytes.
pub fn thumbnail_bmp(path: &std::path::Path, size: u32) -> Option<Vec<u8>> {
    imp::thumbnail_bmp(path, size)
}

/// Encode top-down 32-bit BGRA pixels as a BMP file.
pub fn bmp_from_bgra(width: u32, height: u32, bgra: &[u8]) -> Vec<u8> {
    let data = (width * height * 4) as usize;
    let mut out = Vec::with_capacity(54 + data);
    let file_size = 54 + data as u32;
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&file_size.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&(-(height as i32)).to_le_bytes()); // negative: rows top to bottom
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    out.extend_from_slice(&(data as u32).to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&bgra[..data.min(bgra.len())]);
    out
}

#[cfg(windows)]
mod imp {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_THUMBNAILONLY,
    };

    pub fn thumbnail_bmp(path: &std::path::Path, size: u32) -> Option<Vec<u8>> {
        // A thread of our own keeps COM's apartment rules away from the caller's thread.
        let p = path.to_path_buf();
        std::thread::spawn(move || unsafe { render(&p, size) })
            .join()
            .ok()
            .flatten()
    }

    unsafe fn render(path: &std::path::Path, size: u32) -> Option<Vec<u8>> {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let out = (|| {
            let wide: Vec<u16> = path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let factory: IShellItemImageFactory =
                SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None).ok()?;
            let hbmp = factory
                .GetImage(
                    SIZE {
                        cx: size as i32,
                        cy: size as i32,
                    },
                    SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK,
                )
                .ok()?;
            let mut bm = BITMAP::default();
            let got = GetObjectW(
                HGDIOBJ(hbmp.0),
                std::mem::size_of::<BITMAP>() as i32,
                Some(&mut bm as *mut _ as *mut _),
            );
            let result = if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
                None
            } else {
                let (w, h) = (bm.bmWidth as u32, bm.bmHeight as u32);
                let mut info = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: w as i32,
                        biHeight: -(h as i32),
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };
                let mut buf = vec![0u8; (w * h * 4) as usize];
                let dc = GetDC(None);
                let lines = GetDIBits(
                    dc,
                    hbmp,
                    0,
                    h,
                    Some(buf.as_mut_ptr() as *mut _),
                    &mut info,
                    DIB_RGB_COLORS,
                );
                ReleaseDC(None, dc);
                (lines as u32 == h).then(|| super::bmp_from_bgra(w, h, &buf))
            };
            let _ = DeleteObject(HGDIOBJ(hbmp.0));
            result
        })();
        if init {
            CoUninitialize();
        }
        out
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn thumbnail_bmp(_path: &std::path::Path, _size: u32) -> Option<Vec<u8>> {
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn bmp_header_is_valid() {
        let b = super::bmp_from_bgra(2, 1, &[0, 0, 255, 255, 255, 0, 0, 255]);
        assert_eq!(&b[..2], b"BM");
        assert_eq!(
            u32::from_le_bytes(b[2..6].try_into().unwrap()) as usize,
            b.len()
        );
        assert_eq!(b.len(), 54 + 8);
        assert_eq!(
            i32::from_le_bytes(b[22..26].try_into().unwrap()),
            -1,
            "top-down"
        );
    }

    #[test]
    fn no_shell_off_windows() {
        #[cfg(not(windows))]
        assert!(super::thumbnail_bmp(std::path::Path::new("x.docx"), 256).is_none());
    }
}
