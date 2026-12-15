//! The links of the About dialog (docs/spec/ui.md「バージョン情報」). The page names one by its
//! kind and the address is fixed here, so the page cannot ask for any other address with them.

use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Link {
    /// tokage works' own site.
    Site,
    /// This app's repository (how to use it, changes, where to report problems).
    Github,
    X,
    Booth,
}

impl Link {
    pub fn url(self) -> &'static str {
        match self {
            Link::Site => "https://tokage-lab.com/",
            Link::Github => env!("CARGO_PKG_REPOSITORY"),
            Link::X => "https://x.com/vrctokage",
            Link::Booth => "https://tokageworks.booth.pm/",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_kind_has_its_address() {
        let link = |s: &str| serde_json::from_str::<Link>(s).unwrap().url();
        assert_eq!(link("\"site\""), "https://tokage-lab.com/");
        assert_eq!(link("\"github\""), "https://github.com/tokage-works/vesta");
        assert_eq!(link("\"x\""), "https://x.com/vrctokage");
        assert_eq!(link("\"booth\""), "https://tokageworks.booth.pm/");
    }

    #[test]
    fn an_address_is_not_a_link() {
        assert!(serde_json::from_str::<Link>("\"https://example.com/\"").is_err());
        assert!(serde_json::from_str::<Link>("\"C:\\\\Windows\"").is_err());
    }
}
