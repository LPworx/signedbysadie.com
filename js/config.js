// Where the order API lives. Local copies of the site talk to `wrangler dev`.
window.SADIE_API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  ? 'http://127.0.0.1:8787'
  : 'https://api.signedbysadie.com';
