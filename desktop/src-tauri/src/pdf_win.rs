//! Save as PDF on Windows: WebView2 prints the page straight into a PDF file (ICoreWebView2_7::PrintToPdf), with
//! no print dialog, at the chosen paper size. The page's @page rule sets the margins, as when it prints; the same
//! margins are given here too, so the PDF comes out the same whichever WebView2 takes.

use std::sync::mpsc::Sender;

use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
use webview2_com::PrintToPdfCompletedHandler;
use windows_core::{Interface, HSTRING};

/// Starts writing the page to a PDF at `path`, on paper of `width` x `height` points with `margin` points on every
/// side. Runs on the main thread; `done` receives whether the PDF was written.
pub fn start(webview: &tauri::webview::PlatformWebview, path: &str, width: f64, height: f64, margin: f64, done: Sender<bool>) -> Result<(), String> {
    let err = |e: windows_core::Error| e.message().to_string();
    const OLD: &str = "Save as PDF needs a newer Microsoft Edge WebView2. Update Windows, or use Print and choose Microsoft Print to PDF.";
    unsafe {
        let core = webview.controller().CoreWebView2().map_err(err)?;
        let view: ICoreWebView2_7 = core.cast().map_err(|_| OLD.to_string())?;
        let env: ICoreWebView2Environment6 = webview.environment().cast().map_err(|_| OLD.to_string())?;
        let settings = env.CreatePrintSettings().map_err(err)?;
        let inches = |pt: f64| pt / 72.0;
        settings.SetPageWidth(inches(width)).map_err(err)?;
        settings.SetPageHeight(inches(height)).map_err(err)?;
        settings.SetMarginTop(inches(margin)).map_err(err)?;
        settings.SetMarginBottom(inches(margin)).map_err(err)?;
        settings.SetMarginLeft(inches(margin)).map_err(err)?;
        settings.SetMarginRight(inches(margin)).map_err(err)?;
        settings.SetShouldPrintBackgrounds(true).map_err(err)?;
        settings.SetShouldPrintHeaderAndFooter(false).map_err(err)?;
        let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, written| {
            let _ = done.send(result.is_ok() && written);
            Ok(())
        }));
        view.PrintToPdf(&HSTRING::from(path), &settings, &handler).map_err(err)?;
    }
    Ok(())
}
