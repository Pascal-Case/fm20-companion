//! Font choices belong to the local dashboard, not to an FM save or an export.
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, path::Path};
use windows::Win32::{Foundation::LPARAM, Graphics::Gdi::*};

pub const FILE: &str = "appearance.json";

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub font_family: String,
}

pub type Families = BTreeSet<String>;

fn usable(name: &str) -> bool {
    !name.trim().is_empty() && !name.starts_with('@') && !name.chars().any(char::is_control)
}

unsafe extern "system" fn collect(
    font: *const LOGFONTW,
    _: *const TEXTMETRICW,
    _: u32,
    context: LPARAM,
) -> i32 {
    // EnumFontFamiliesExW invokes this callback synchronously. The set and
    // font descriptor remain valid for the duration of the call.
    let font = unsafe { &*font };
    let out = unsafe { &mut *(context.0 as *mut Families) };
    let name = &font.lfFaceName;
    let len = name.iter().position(|&c| c == 0).unwrap_or(name.len());
    if font.lfCharSet != SYMBOL_CHARSET
        && let Ok(name) = String::from_utf16(&name[..len])
        && usable(&name)
    {
        out.insert(name);
    }
    1
}

pub fn installed() -> Families {
    let mut families = Families::new();
    let filter = LOGFONTW {
        lfCharSet: DEFAULT_CHARSET,
        ..Default::default()
    };
    unsafe {
        let dc = GetDC(None);
        if !dc.is_invalid() {
            EnumFontFamiliesExW(
                dc,
                &filter,
                Some(collect),
                LPARAM((&mut families as *mut Families) as isize),
                0,
            );
            ReleaseDC(None, dc);
        }
    }
    families
}

pub fn parse(json: &str, families: &Families) -> Option<Choice> {
    let choice: Choice = serde_json::from_str(json).ok()?;
    (choice.font_family.is_empty() || families.contains(&choice.font_family)).then_some(choice)
}

pub fn load(dir: &Path, families: &Families) -> Choice {
    fs::read_to_string(dir.join(FILE))
        .ok()
        .and_then(|raw| parse(&raw, families))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_default_and_an_installed_family_only() {
        let names = Families::from(["테스트 글꼴".to_string()]);
        assert!(parse(r#"{"font_family":"테스트 글꼴"}"#, &names).is_some());
        assert!(parse(r#"{"font_family":""}"#, &names).is_some());
        for data in [
            "not json",
            r#"{"font_family":null}"#,
            r#"{"font_family":"missing"}"#,
            r#"{"font_family":"테스트 글꼴","file":"other"}"#,
        ] {
            assert!(parse(data, &names).is_none());
        }
        assert!(!usable("@Vertical"));
        assert!(!usable("Bad\nName"));
    }

    #[test]
    fn selection_survives_reopening_and_a_missing_font_reverts_to_default() {
        let dir =
            std::env::temp_dir().join(format!("fm20-font-{}-{}", std::process::id(), crate::now()));
        fs::create_dir(&dir).unwrap();
        let names = Families::from(["Example".to_string()]);
        assert_eq!(load(&dir, &names).font_family, "");
        crate::save(
            &dir,
            FILE,
            &Choice {
                font_family: "Example".into(),
            },
        )
        .unwrap();
        assert_eq!(load(&dir, &names).font_family, "Example");
        assert_eq!(load(&dir, &Families::new()).font_family, "");
        crate::save(&dir, FILE, &Choice::default()).unwrap();
        assert_eq!(load(&dir, &names).font_family, "");
        fs::remove_file(dir.join(FILE)).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
