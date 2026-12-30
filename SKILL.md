---
name: clone-higgsfield
description: Build your own Higgsfield-style AI image and video studio that runs on your computer with your own fal key. Sets up a tested starter app with an Images tab, a Videos tab, six models, picture uploads, a saved library and the price on every button, then helps you add to it. Use when the user says "clone higgsfield", "build my own higgsfield", "build an AI video studio", "make my own image and video generator", or runs /clone-higgsfield. Also use to add a model or feature to a studio this skill already built.
---

# Clone Higgsfield

You're setting up a working AI image and video studio on the user's computer. A tested starter app is in this skill's `starter/` folder. **Copy it. Don't rewrite it.** The user should be making their first picture within a few minutes, and can change anything after that.

Assume the user isn't a developer. Run the commands yourself and explain things in plain words.

## Rules

- **Never ask for the fal key in chat.** The user pastes it into the studio's own screen, which saves it to `.env`. Don't read, print or copy `.env`.
- **Never spend money without a yes.** fal charges for every picture and clip. Before you start one yourself, give the model, size, length and estimated cost, then wait. Clicks the user makes in the studio are theirs.
- **Never send a paid request twice because the first one looked stuck.** Check its state in the studio first.
- **Never overwrite an existing folder.** If one is there, it may hold their library.
- **Give it their name, not Higgsfield's.** Don't use Higgsfield's logo, artwork, text or code. If they ask to match its look, build the same kind of layout with their own brand.

## 1. Set it up

If the user already has a studio from this skill (a folder with `server.mjs` and `public/models.mjs`), go to step 5.

1. Run `node --version`. It needs version 20 or newer. If it's missing or older, send them to https://nodejs.org for the LTS installer and wait.
2. Ask one question: what do they want to call it, and do they have a brand color? Say you'll use "My AI Studio" and orange if they don't mind. If they already told you, skip this.
3. Copy everything in this skill's `starter/` folder to `./my-ai-studio` in the current folder, or a folder named after their studio. Include the hidden `.gitignore`.
4. Put their name and color in `config.json`. The color must be a hex code that dark text is readable on, because it's the button color.
5. In the new folder, run `npm test` and `npm run check`. Both are free. `npm test` runs the whole app against a pretend fal. `npm run check` compares the model list with fal's live one. If a model shows `CHANGED`, open the link it prints and fix that entry in `public/models.mjs` before going on.

There's nothing to `npm install`.

## 2. Start it

Run `node server.mjs` in the background from the studio folder. It prints its address, normally http://localhost:4321. If that port is busy it picks the next one, so use the address it prints. Open it in their browser.

Tell them how to start it next time: open a terminal in that folder and run `node server.mjs`.

## 3. Connect fal

The studio asks for a fal key when it opens. Tell them to:

1. Sign up at https://fal.ai and add a few dollars of credit.
2. Create a key at https://fal.ai/dashboard/keys.
3. Paste it into the studio. It checks the key for free before saving it.

Then wait for them to say it's connected. If they paste the key into chat anyway, don't repeat it. Ask them to put it in the studio, and suggest they replace that key later.

## 4. Make the first two things

Walk them through it in the studio so they see how it works:

1. **An image.** Images tab, Nano Banana 3, 1K. About $0.05.
2. **A video from that image.** Open the image, choose **Turn into a video**, pick Gemini Omni Flash 1.2 at 360p for 3 seconds, and describe what happens. About $0.08.

If something fails, the card says why. Results are saved in `library/` in the studio folder.

## 5. Write WHATS-LEFT.md

Read `reference/whats-left.md` in this skill. Write `WHATS-LEFT.md` in the studio folder from it, following the notes at the top.

Then ask which one they want to build first, and suggest one that fits what they told you they make.

## Changing the studio later

| File | What's in it |
|---|---|
| `config.json` | Name and button color |
| `public/models.mjs` | Models, options, prices and the request each one sends |
| `public/app.js`, `style.css`, `index.html` | The screen |
| `server.mjs` | Library, saving, and following each render |
| `fal.mjs` | Every call to fal |
| `test.mjs` | Free tests. Run them after every change |

**Adding a model:** read `https://fal.ai/models/<endpoint>/llms.txt` for its options and price. Copy the closest entry in `public/models.mjs`, change it to match, and run `npm run check` and `npm test`. Never guess a price or an option. Then offer one cheap test and wait for a yes.

**Keep these when you change things:**
- A job is written to disk before the paid request is sent.
- A dropped connection while sending is marked "unknown" and never resent.
- A finished result that fails to download can be saved again for free.
- The server only answers this computer. Putting it on the internet as it is would let anyone spend the user's credit. It needs sign-in and spending limits first.
