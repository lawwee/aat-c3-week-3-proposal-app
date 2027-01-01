# Getting started: Koya Talent Proposals

This app turns the details of a client call into a proposal.

1. A **salesperson** enters the details, and Claude writes the draft.
2. The salesperson edits or revises it, then submits it.
3. An **approver** approves it or asks for changes.
4. The salesperson emails the client a private link, where they can read the proposal and download a PDF.

Every step is recorded in the proposal's history. Nothing can be sent without approval.

The assignment brief is in [README.md](README.md) and [PRD.md](PRD.md).

## What you need

| | Where to get it |
|---|---|
| Node.js 22.1 or later | [nodejs.org](https://nodejs.org) |
| A Postgres database | [neon.com](https://neon.com) |
| A Claude API key | [platform.claude.com](https://platform.claude.com) |
| A Gmail account with 2-Step Verification, and an app password | [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) |

You can start without Gmail. Everything works except sending.

## Set it up

Run these in the project folder, in PowerShell.

**1. Install the packages**

```powershell
npm install
```

**2. Create your settings file**

Do this only if you don't already have a `.env` file, because it would be replaced.

```powershell
Copy-Item .env.example .env
```

**3. Fill in `.env`**

| Setting | What to enter |
|---|---|
| `DATABASE_URL` | The connection string from Neon |
| `CLAUDE_API_KEY` | Your Claude API key |
| `CLAUDE_MODEL` | Keep `claude-haiku-5-5`, or enter another Claude model |
| `SALES_PASSWORD` | A long password for salespeople |
| `APPROVER_PASSWORD` | A different long password for approvers |
| `SESSION_SECRET` | A long random value. The command below makes one. |
| `GMAIL_USER` | The Gmail address that sends proposals |
| `GMAIL_APP_PASSWORD` | The 16-letter app password, not your normal password |
| `APP_URL` | `http://localhost:3000` on your computer, or the live address once deployed |

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Never commit or share `.env`. Git already ignores it.

**4. Create the database tables**

```powershell
npm run db:push
```

**5. Start the app**

```powershell
npm run dev
```

**6. Check that it works**

Open [localhost:3000/api/health](http://localhost:3000/api/health). It should say `"ok":true`. Then open [localhost:3000](http://localhost:3000) and sign in.

## Try it once

Use your own email address as the client's.

1. Sign in as **Salesperson** with any name. That name appears on the proposal.
2. Choose **New proposal**, fill in the form and choose **Save draft**.
3. Choose **Generate proposal**. This usually takes a few seconds.
4. If a yellow `[NEEDS INPUT: ...]` mark appears, fill it in with **Edit text**.
5. Choose **Submit for approval**.
6. In a private window, sign in as **Approver**. Open the proposal and approve it.
7. Back in the first window, send it and check your inbox.

With `APP_URL` set to `localhost`, the link in the email opens only on your computer.

## Put it on Vercel

1. Push the project to GitHub, then import it in Vercel.
2. Add every setting from the table above under the project's environment variables.
3. Set `APP_URL` to the live address, such as `https://your-app.vercel.app`. Otherwise clients can't open their links.
4. If the live site has its own database, put its address in `DATABASE_URL` in your `.env` and run `npm run db:push` once.
5. Deploy, then open `/api/health` on the live site.

After changing a setting in Vercel, deploy again for it to take effect.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app for development |
| `npm run typecheck` | Checks the code for type errors |
| `npm run build` | Makes the production version |
| `npm run start` | Runs the production version after a build |
| `npm run db:push` | Updates the database after a change to `db/schema.ts` |

Run `typecheck` and `build` before you deploy.

## Where things are

| Folder or file | What is in it |
|---|---|
| `app/login` | Sign-in |
| `app/proposals` | The staff pages, and the actions behind their buttons |
| `app/p/[token]` | The client's page and PDF |
| `lib/prompt.ts` | What Claude is told to write |
| `lib/proposal.ts` | How the document is put together |
| `lib/status.ts` | Which status changes are allowed, and for whom |
| `lib/email.ts`, `lib/bounce.ts` | Sending, and checking for bounced emails |
| `db/schema.ts` | The database tables |

## Rules the app follows

- Claude writes only the introduction, scope, approach and deliverables. Price, timeline, names and dates come from what staff enter.
- Missing details are marked, not guessed, and they block approval.
- Supporting material is used as information only. Instructions inside it are ignored.
- Editing an approved proposal means reopening it, which removes the approval.
- The client gets exactly the version that was approved, and it is never sent twice.
- A sent proposal stays locked unless Gmail reports that the email bounced.

The full list is in [CLAUDE.md](Claude.md).

## If something goes wrong

| Problem | What to do |
|---|---|
| Health says `unreachable` | Check `DATABASE_URL`. |
| Health is fine, but pages or sign-in fail | Run `npm run db:push`. The tables may be missing. |
| The right password is refused | Check that `SALES_PASSWORD`, `APPROVER_PASSWORD` and `SESSION_SECRET` are all filled in, then restart the app. |
| "Too many failed tries" | Wait 5 minutes. |
| "Proposal generation is not set up correctly" | Check `CLAUDE_API_KEY`, `CLAUDE_MODEL` and your Claude account's credit. |
| "Gmail rejected the login" | Create a new app password and update `GMAIL_APP_PASSWORD`. |
| "Delivery unconfirmed" | Look in Gmail's Sent folder, then mark the proposal as sent or not sent. |
| The client can't open the link | Check `APP_URL`. The link also stops working if the approval is removed. |

Errors are also written to the terminal, or to the logs in Vercel. Most failures appear in the proposal's history too.

## Known limits

- Everyone with the same role shares one password and types their own name, so the history does not prove who did something. Give each person their own sign-in before real company use.
- Claude's wording varies, so always read a proposal before approving it.
- Some mail systems discard email without telling the sender. The app can't detect that.
- Gmail limits how many emails an account can send each day.
