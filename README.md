# AthenaAI Technologies

Landing page for AthenaAI Technologies: landing pages for businesses with a built-in AI chatbot. Hebrew by default, with an English toggle.

Single static file (`index.html`), served with GitHub Pages.

## AI chat

The chat in the "why" section talks to Claude through a small Cloudflare Worker in `chat-worker/`, which holds the API key and the business knowledge (`chat-worker/src/knowledge.js`). Setup steps are in `chat-worker/README.md`. Until `CHAT_ENDPOINT` in `index.html` is set, the chat answers with scripted replies.

## Niche landing pages (for ad groups)

- `lawyers.html` → https://athenaai-technologies.com/lawyers (law firms, with illustrative examples)
- `chatbot.html` → https://athenaai-technologies.com/chatbot (AI chatbot for an existing site)

They reuse the home page's design, form, chat and scripts (copied, so a change to shared styles or scripts in `index.html` needs the same change here). Every page must keep the GTM-MXQ25Z4T snippets in head and body, `#form .done`, `.handoff`, and the `wa.me` / `tel:` links, because conversions are measured on them.
