# Review rules

1. Route every custom Enter action, including modified shortcuts and menu activation, through the shared IME helper and include its handler in the call-site tests.
2. Verify a progressively enhanced control against the existing mesh design in both themes at phone, tablet and desktop widths on Chromium, Firefox and WebKit.
3. Exercise both composition event orders on a real field. After compositionend, a confirming Enter with keyCode 229 must leave the draft editable until the next ordinary Enter.
4. Style the visible switch track and thumb from the first render. Check the first visible frame for a native checkbox.
5. Declare newly supported input attributes on React's InputHTMLAttributes and verify that the typed JSX emits the intended DOM attribute.
6. Remove the dependency, loader and bundler rule together when retiring a polyfill. Any retained source rewrite must fail a test when its expected input changes.
