//! Saving a certificate or achievement picture. The interface draws the picture on a canvas; Rust only checks that what it
//! is asked to write really is a modest PNG and writes it where the owner chose. Nothing here records or awards anything.

/// Largest picture accepted (bytes) and the largest side (pixels).
pub const MAX_BYTES: usize = 6_000_000;
pub const MAX_SIDE: u32 = 4096;
const MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// A PNG with a valid signature, an IHDR first, sane dimensions and an IEND last.
pub fn check_png(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() > MAX_BYTES {
        return Err("the picture is too large".into());
    }
    if bytes.len() < 8 + 25 + 12 || bytes[..8] != MAGIC {
        return Err("that is not a PNG picture".into());
    }
    if &bytes[12..16] != b"IHDR" || bytes[8..12] != [0, 0, 0, 13] {
        return Err("that is not a valid PNG picture".into());
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE {
        return Err("the picture has unreasonable dimensions".into());
    }
    let n = bytes.len();
    if bytes[n - 12..n - 8] != [0, 0, 0, 0] || &bytes[n - 8..n - 4] != b"IEND" {
        return Err("the PNG picture is cut short".into());
    }
    Ok((w, h))
}

/// A file stem made only of letters, digits, dash and underscore.
pub fn safe_stem(name: &str) -> String {
    let s: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).take(60).collect();
    if s.is_empty() { "certificate".to_string() } else { s }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut v = MAGIC.to_vec();
        v.extend([0, 0, 0, 13]);
        v.extend(b"IHDR");
        v.extend(w.to_be_bytes());
        v.extend(h.to_be_bytes());
        v.extend([8, 6, 0, 0, 0]);
        v.extend([0, 0, 0, 0]); // crc (not checked: the picture is only written, never decoded here)
        v.extend([0, 0, 0, 0]);
        v.extend(b"IEND");
        v.extend([0xae, 0x42, 0x60, 0x82]);
        v
    }

    #[test]
    fn a_well_formed_png_passes_and_reports_its_size() {
        assert_eq!(check_png(&png(800, 560)), Ok((800, 560)));
    }

    #[test]
    fn other_files_are_refused() {
        assert!(check_png(b"<svg onload=alert(1)></svg>").is_err());
        assert!(check_png(&[]).is_err());
        let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe0];
        jpeg.extend(vec![0u8; 80]);
        assert!(check_png(&jpeg).is_err());
        let mut not_ihdr = png(10, 10);
        not_ihdr[12..16].copy_from_slice(b"IDAT");
        assert!(check_png(&not_ihdr).is_err());
    }

    #[test]
    fn truncated_oversized_and_empty_pictures_are_refused() {
        let mut cut = png(10, 10);
        cut.truncate(cut.len() - 6);
        assert!(check_png(&cut).is_err());
        assert!(check_png(&png(0, 10)).is_err());
        assert!(check_png(&png(10, MAX_SIDE + 1)).is_err());
        let mut big = png(10, 10);
        big.splice(33..33, vec![0u8; MAX_BYTES]);
        assert!(check_png(&big).is_err());
    }

    #[test]
    fn file_stems_cannot_carry_a_path() {
        assert_eq!(safe_stem("../../evil name.png"), "evilnamepng");
        assert_eq!(safe_stem("???"), "certificate");
        assert_eq!(safe_stem("my-cert_1"), "my-cert_1");
    }
}
