// The Windows launcher starts from a file URL. A server redirect from the
// login endpoint would retain Sec-Fetch-Site: cross-site in Edge. Finish that
// navigation on a data-free document so /studio gets a same-origin request.
// Never relay login parameters or relax the desktop guard for the catalog.
export async function GET() {
  if (process.env.MDF_DESKTOP !== "1")
    return new Response(null, { status: 404 });
  return new Response(
    `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="color-scheme" content="dark light"><meta http-equiv="refresh" content="0;url=/studio"><title>Regia | MellodifAI</title></head><body><a href="/studio">Apri Regia</a></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
