//! Save as PDF in the Mac app: the page is printed straight into a PDF file, without the print dialog.
//!
//! WebKit lays the page out for print exactly as Print… does (the page's @page rules set the paper size and
//! margins), and AppKit's "save" print job writes the result to the file chosen in the Save panel. A web view's
//! print operation must run modally for its window (a plain run gives blank pages), so the result arrives in a
//! delegate callback.

use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::sync::mpsc::Sender;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject};
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintSaveJob, NSWindow};
use objc2_core_foundation::CGSize;
use objc2_foundation::{NSString, NSURL};
use objc2_web_kit::WKWebView;

pub struct Ivars {
    done: Cell<Option<Sender<bool>>>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and the delegate is only used on the main thread.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "CowdreyMDSavePdfDelegate"]
    #[ivars = Ivars]
    struct SavePdfDelegate;

    impl SavePdfDelegate {
        // - (void)printOperationDidRun:(NSPrintOperation *)op success:(BOOL)success contextInfo:(void *)info
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: *mut AnyObject, success: Bool, _context: *mut c_void) {
            if let Some(done) = self.ivars().done.take() {
                let _ = done.send(success.as_bool());
            }
        }
    }
);

impl SavePdfDelegate {
    fn new(mtm: MainThreadMarker, done: Sender<bool>) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Ivars { done: Cell::new(Some(done)) });
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    // AppKit does not keep the delegate alive: the latest one is kept here until the next PDF replaces it.
    static DELEGATE: RefCell<Option<Retained<SavePdfDelegate>>> = const { RefCell::new(None) };
}

/// Starts writing the page to a PDF at `path`, on paper of `width` x `height` points. Must run on the main
/// thread; `done` receives whether the PDF was written. The margins come from the page's @page rule.
pub fn start(
    webview: *mut c_void,
    window: *mut c_void,
    path: &str,
    title: &str,
    width: f64,
    height: f64,
    done: Sender<bool>,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("Save as PDF must start on the main thread")?;
    if webview.is_null() || window.is_null() {
        return Err("There is no page to save".into());
    }
    // SAFETY: Tauri hands over the window's WKWebView and NSWindow, which outlive this call.
    let webview: &WKWebView = unsafe { &*(webview as *const WKWebView) };
    let window: &NSWindow = unsafe { &*(window as *const NSWindow) };

    let info = NSPrintInfo::new();
    info.setPaperSize(CGSize::new(width, height));
    // No margins here: the page's own @page rule sets them, as when it prints.
    info.setTopMargin(0.0);
    info.setBottomMargin(0.0);
    info.setLeftMargin(0.0);
    info.setRightMargin(0.0);
    info.setHorizontallyCentered(false);
    info.setVerticallyCentered(false);
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    unsafe {
        info.setJobDisposition(NSPrintSaveJob);
        let dict = info.dictionary();
        let _: () = msg_send![&*dict, setObject: &*url, forKey: NSPrintJobSavingURL];
    }

    let op = unsafe { webview.printOperationWithPrintInfo(&info) };
    op.setShowsPrintPanel(false);
    op.setShowsProgressPanel(false);
    op.setJobTitle(Some(&NSString::from_str(title)));
    // Without a frame the print view lays out nothing (blank pages).
    if let Some(view) = op.view() {
        view.setFrame(webview.bounds());
    }

    let delegate = SavePdfDelegate::new(mtm, done);
    let target: &AnyObject = &delegate;
    unsafe {
        op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            window,
            Some(target),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
    }
    DELEGATE.with(|d| *d.borrow_mut() = Some(delegate));
    Ok(())
}

/// The window shows the open document: the file's icon in the title bar (its represented file) and, while it has
/// unsaved changes, the dot in the close button. Runs on the main thread.
pub fn show_document(window: *mut c_void, path: Option<&str>, edited: bool) {
    if window.is_null() || MainThreadMarker::new().is_none() {
        return;
    }
    // SAFETY: Tauri hands over the window's NSWindow, which outlives the app's windows; we are on the main thread.
    let window: &NSWindow = unsafe { &*(window as *const NSWindow) };
    window.setRepresentedFilename(&NSString::from_str(path.unwrap_or("")));
    window.setDocumentEdited(edited);
}
