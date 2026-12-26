fn main() -> std::io::Result<()> {
    println!("cargo:rerun-if-changed=web/companion.ico");
    if std::env::var_os("CARGO_CFG_WINDOWS").is_some() {
        winresource::WindowsResource::new()
            .set("ProductName", "FM20 Companion")
            .set("FileDescription", "FM20 Companion")
            .set_icon("web/companion.ico")
            .compile()?;
    }
    Ok(())
}
