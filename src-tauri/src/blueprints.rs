use std::os::windows::process::CommandExt;
use std::process::Command;

fn fetch(id: &str) -> Result<String, String> {
    let mut url = String::from("https://gameheads.gg/en/g/endfield/blueprints");
    if !id.is_empty() {
        if id.len() != 10
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("Invalid blueprint ID".into());
        }
        url.push('/');
        url.push_str(id);
    }
    // Use Windows' bundled client without user config, redirects or a visible console.
    let client =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows unavailable")?)
            .join("System32")
            .join("curl.exe");
    let output = Command::new(client)
        .creation_flags(0x08000000)
        .args([
            "-q",
            "--silent",
            "--fail",
            "--max-time",
            "20",
            "--max-filesize",
            "4000000",
            &url,
        ])
        .output()
        .map_err(|_| "Windows download unavailable")?;
    if !output.status.success() || output.stdout.len() > 4_000_000 {
        return Err("GameHeads unavailable".into());
    }
    String::from_utf8(output.stdout).map_err(|_| "Invalid blueprint page".into())
}

#[tauri::command]
pub async fn blueprint_page(id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || fetch(&id))
        .await
        .map_err(|_| "Blueprint download interrupted")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_source() {
        assert!(fetch("../outside").is_err());
    }
    #[test]
    #[ignore]
    fn live_index() {
        assert!(fetch("").unwrap().contains("inGameBlueprintCodes"));
        assert!(fetch("TeUGVCJWTC").unwrap().contains("layoutBlob"));
    }
}
