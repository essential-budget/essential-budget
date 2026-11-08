/** Explicit user-requested print preview; secrets remain in transient DOM only. */
export function openRecoverySheet(input: {
  title: string;
  budget: string;
  passphraseLabel: string;
  passphrase: string;
  help: string;
  print: string;
  close: string;
  language: string;
}): (() => void) | undefined {
  let opened: Window | null = null;
  try {
    const sheet = window.open(
      "about:blank",
      "_blank",
      "popup,width=640,height=720",
    );
    if (!sheet) return undefined;
    opened = sheet;
    sheet.opener = null;
    const page = sheet.document;
    page.title = input.title;
    page.documentElement.lang = input.language;
    const heading = page.createElement("h1");
    heading.textContent = input.title;
    const budget = page.createElement("p");
    budget.textContent = input.budget;
    const label = page.createElement("h2");
    label.textContent = input.passphraseLabel;
    const phrase = page.createElement("pre");
    phrase.textContent = input.passphrase;
    const help = page.createElement("p");
    help.textContent = input.help;
    const print = page.createElement("button");
    print.textContent = input.print;
    const close = page.createElement("button");
    close.textContent = input.close;
    const style = page.createElement("style");
    style.textContent =
      "body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.5}pre{white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid;padding:1rem}button{font:inherit;margin-right:1rem;padding:.5rem 1rem}@media print{button{display:none}}";
    const dispose = () => {
      phrase.textContent = "";
      sheet.close();
    };
    print.addEventListener("click", () => sheet.print());
    close.addEventListener("click", dispose);
    sheet.addEventListener("afterprint", dispose, { once: true });
    page.head.append(style);
    page.body.replaceChildren(
      heading,
      budget,
      label,
      phrase,
      help,
      print,
      close,
    );
    sheet.focus();
    return dispose;
  } catch {
    try {
      opened?.document.body.replaceChildren();
      opened?.close();
    } catch {
      /* The browser may already have closed the preview. */
    }
    return undefined;
  }
}
