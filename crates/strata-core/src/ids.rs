//! New ids in Archi's format (`UUIDFactory.createID`): `id-` and a random (version 4) UUID's 32
//! hex digits, without dashes. The core has no clock or entropy of its own on the web, so the
//! generator is seeded by the caller (the app passes `crypto.getRandomValues`); two sessions
//! seeded differently do not collide, which matters when models are merged in Git (coArchi).

/// A seeded generator of Archi ids (splitmix64).
#[derive(Debug, Clone)]
pub struct IdGen {
    state: u64,
}

impl IdGen {
    pub fn new(seed: u64) -> IdGen {
        IdGen { state: seed }
    }

    /// A seed from the clock and the address space where there is one (tests and the command
    /// line); on the web the app seeds the generator itself.
    pub fn from_entropy() -> IdGen {
        IdGen::new(entropy())
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// `id-` and 32 lowercase hex digits shaped like a version 4 UUID.
    pub fn next_id(&mut self) -> String {
        let hi = (self.next_u64() & !0xF000) | 0x4000;
        let lo = (self.next_u64() & !(0b11 << 62)) | (0b10 << 62);
        format!("id-{hi:016x}{lo:016x}")
    }

    /// A name for an added image as Archi's `EcoreUtil.generateUUID` makes one: `_` and 128
    /// random bits in 22 characters of URL-safe base64 (`_ad8YQI9BEfCZHKJivCqCyg`).
    pub fn next_uuid(&mut self) -> String {
        const ALPHABET: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let bits = (u128::from(self.next_u64()) << 64) | u128::from(self.next_u64());
        let mut out = String::from("_");
        // 22 six-bit digits cover 132 bits: the last digit holds the final 2 bits, shifted up.
        for i in 0..22 {
            let shift = 128i32 - 6 * (i + 1);
            let digit = if shift >= 0 {
                (bits >> shift) & 0x3f
            } else {
                (bits << -shift) & 0x3f
            };
            out.push(ALPHABET[digit as usize] as char);
        }
        out
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn entropy() -> u64 {
    let mut seed = 0x5EED_u64;
    if let Ok(d) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        seed ^= d.as_nanos() as u64;
    }
    let local = 0u8;
    seed ^ (&local as *const u8 as u64).rotate_left(32)
}

/// No clock on the web: the app seeds the generator (`Editor::seed_ids`).
#[cfg(target_arch = "wasm32")]
fn entropy() -> u64 {
    0x5EED
}

impl Default for IdGen {
    fn default() -> IdGen {
        IdGen::from_entropy()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_look_like_archis() {
        let mut g = IdGen::new(7);
        let id = g.next_id();
        assert_eq!(id.len(), 35);
        assert!(id.starts_with("id-"));
        let hex = &id[3..];
        assert!(
            hex.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
        // Version 4, RFC 4122 variant, as java.util.UUID.randomUUID writes them.
        assert_eq!(&hex[12..13], "4");
        assert!(matches!(&hex[16..17], "8" | "9" | "a" | "b"));
        assert_ne!(g.next_id(), id);
        assert_eq!(IdGen::new(7).next_id(), id, "seeded: reproducible");
        assert_ne!(IdGen::new(8).next_id(), id);
    }

    #[test]
    fn image_names_look_like_archis() {
        let mut g = IdGen::new(7);
        let uuid = g.next_uuid();
        assert_eq!(uuid.len(), 23, "{uuid}");
        assert!(uuid.starts_with('_'));
        assert!(
            uuid[1..]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );
        assert_ne!(g.next_uuid(), uuid);
    }
}
