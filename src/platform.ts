/** True inside the phone app (Android WebView). Drives touch behaviour; layout also adapts by width. */
export const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
