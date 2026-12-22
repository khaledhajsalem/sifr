//! Write the page, as print media lays it out, to a PDF file.
//!
//! The web view prepares a printable copy of one note; this asks WebView2 to render
//! it straight to a file, so no print dialog is involved. Other platforms have no
//! such call and go through the system print dialog instead (see `commands::note_pdf`).

#![cfg(windows)]

use std::path::Path;
use std::sync::mpsc;
use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
use webview2_com::PrintToPdfCompletedHandler;
use windows_core::{Interface, HSTRING};

const MM_PER_INCH: f64 = 25.4;

#[derive(Clone, Copy)]
pub enum Paper {
    A4,
    Letter,
}

impl Paper {
    pub fn parse(name: &str) -> Self {
        if name.eq_ignore_ascii_case("letter") {
            Paper::Letter
        } else {
            Paper::A4
        }
    }

    /// Width and height in inches.
    fn size(self) -> (f64, f64) {
        match self {
            Paper::A4 => (210.0 / MM_PER_INCH, 297.0 / MM_PER_INCH),
            Paper::Letter => (8.5, 11.0),
        }
    }
}

/// Render the window's page to `path`. Blocks until the file is written.
/// Must not be called on the main thread, which does the rendering.
pub fn write(window: &WebviewWindow, path: &Path, paper: Paper) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let target = HSTRING::from(path.as_os_str());
    let (width, height) = paper.size();

    window
        .with_webview(move |webview| {
            let done = tx.clone();
            let started = (move || -> windows_core::Result<()> {
                unsafe {
                    let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
                    let settings = webview
                        .environment()
                        .cast::<ICoreWebView2Environment6>()?
                        .CreatePrintSettings()?;
                    settings.SetPageWidth(width)?;
                    settings.SetPageHeight(height)?;
                    // The same margins as the page's own `@page` rule.
                    settings.SetMarginTop(18.0 / MM_PER_INCH)?;
                    settings.SetMarginBottom(20.0 / MM_PER_INCH)?;
                    settings.SetMarginLeft(17.0 / MM_PER_INCH)?;
                    settings.SetMarginRight(17.0 / MM_PER_INCH)?;
                    // Off, so the app's own (possibly dark) canvas never reaches the paper. The note
                    // opts its highlights and table shading back in with `print-color-adjust`.
                    settings.SetShouldPrintBackgrounds(false)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;

                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |status, written| {
                        let _ = done.send(match status {
                            Ok(()) if written => Ok(()),
                            Ok(()) => {
                                Err("The PDF could not be written. Is the file open in another program?".to_string())
                            }
                            Err(error) => Err(error.message()),
                        });
                        Ok(())
                    }));
                    core.PrintToPdf(&target, &settings, &handler)
                }
            })();
            if let Err(error) = started {
                let _ = tx.send(Err(error.message()));
            }
        })
        .map_err(|e| e.to_string())?;

    rx.recv().map_err(|_| "The PDF export was interrupted.".to_string())?
}
