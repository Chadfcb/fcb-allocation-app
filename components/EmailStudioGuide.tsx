"use client";

import { useState, type ReactNode } from "react";

// Email Studio → How to use (added 2026-10-30, per Chad: "we need an
// instructional section in the email studio, or even a tutorial", written
// for whoever designs the emails — that person creates them, someone else
// picks who gets them and sends). Per Chad: no names in the guide.
// Used as the "How to use" tab and, in compact form, as the "?" side panel
// in the email designer. Keep the steps in sync with the real screens
// (EmailDesignerClient, ErnieStudioPanel, EmailStudioClient, EmailSendDialog,
// EmailSentTab) when those change.

type Section = { id: string; title: string; who: "create" | "send"; body: ReactNode };

const K = ({ children }: { children: ReactNode }) => <strong className="text-neutral-100">{children}</strong>;
const Steps = ({ children }: { children: ReactNode }) => <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>;
const Bullets = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
const Tip = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-xs text-neutral-400">💡 {children}</p>
);

export const GUIDE_SECTIONS: Section[] = [
  {
    id: "quick-start",
    title: "Quick start — your first email in 6 steps",
    who: "create",
    body: (
      <>
        <Steps>
          <li>
            On the <K>Emails</K> tab, click <K>+ New email</K>. It opens with a starter layout (logo, headline, text, a green button).
          </li>
          <li>
            Give it a <K>name</K> (top left — only you see this), a <K>subject line</K> and <K>preview text</K> (the grey line after the
            subject in most inboxes).
          </li>
          <li>
            Click on anything in the email to change it: double-click text to type, double-click an image to swap it. Drag new pieces in from
            the blocks panel.
          </li>
          <li>
            Click <K>Save</K> (or press Ctrl+S / Cmd+S). Saving often is a good habit — the page warns you if you try to leave with unsaved
            changes.
          </li>
          <li>
            Click <K>Send me a test</K> to get the real email in your own inbox. Check it on your phone too.
          </li>
          <li>
            When it&apos;s finished, change the status from <K>Draft</K> to <K>Ready</K> and save. That tells whoever sends emails it&apos;s good to go.
          </li>
        </Steps>
        <Tip>You don&apos;t need to add an address or unsubscribe link — every email gets the FCB address and an Unsubscribe link at the bottom automatically when it&apos;s sent.</Tip>
      </>
    ),
  },
  {
    id: "designing",
    title: "Designing an email",
    who: "create",
    body: (
      <>
        <p>
          <K>The screen:</K> the email is in the middle. The buttons along the top of the design area switch between the panels on the
          right: <K>blocks</K> (the grid icon — pieces you can drag in), <K>style</K> (the paintbrush — colors, sizes, spacing),{" "}
          <K>settings</K> (the gear — things like a link&apos;s address) and <K>layers</K> (a list of everything in the email, handy for
          picking small things).
        </p>
        <p className="font-semibold text-neutral-100">Adding things</p>
        <Steps>
          <li>Open the blocks panel and drag a block (Text, Image, Button, Divider, Sections with 1–3 columns, and more) into the email.</li>
          <li>A green line shows where it will land. Let go to drop it.</li>
        </Steps>
        <p className="font-semibold text-neutral-100">Changing things</p>
        <Bullets>
          <li>
            <K>Text:</K> double-click it and type. A small bar appears for bold, italic and links.
          </li>
          <li>
            <K>Images:</K> double-click an image to open the picker — choose from the Creative Library or upload a new file right there.
          </li>
          <li>
            <K>Buttons and links:</K> click it, then use the gear (settings) panel to set where it goes.
          </li>
          <li>
            <K>Colors, sizes, spacing:</K> click the piece, then open the paintbrush (style) panel.
          </li>
          <li>
            <K>Move or delete:</K> click a piece — a small toolbar appears on it with a move handle (drag it), copy and trash.
          </li>
          <li>
            <K>Oops:</K> click <K>↶ Undo</K> or <K>↷ Redo</K> at the top of the page (or Ctrl+Z / Ctrl+Y). They work for every change,
            Ernie&apos;s changes and Make wider included.
          </li>
          <li>
            <K>History ▾</K> lists every step you took since opening the email (&ldquo;Changed text&rdquo;, &ldquo;Moved a part&rdquo;,
            &ldquo;Ernie&apos;s change&rdquo;…), newest on top. Click a step to put the email back to that point. The list starts fresh each
            time you open the email.
          </li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Each account&apos;s name</p>
        <Bullets>
          <li>
            Put <K>{"{{Account Name}}"}</K> in the email once, e.g. &ldquo;Hi {"{{Account Name}}"},&rdquo;. Double-click the text, put the
            cursor where the name goes, then click <K>＋ Account name</K> (or type it). It works in the subject line too.
          </li>
          <li>
            When the email goes out, every account gets its own name there (&ldquo;Hi Tower Liquor,&rdquo;). Nobody types names. A test
            shows &ldquo;Sample Account&rdquo;; addresses typed in by hand or on a list with no business name get &ldquo;Friend&rdquo;.
          </li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Checking how it looks</p>
        <Bullets>
          <li>
            Click <K>📱 Phone view</K> at the top to see the email the way it looks on a phone (click <K>🖥 Desktop view</K> to go back) —
            most people read email on a phone. Check it before marking an email Ready.
          </li>
          <li>
            Emails are <K>700 pixels wide</K> on a computer and shrink to fit on phones. An older email made at 600 pixels? Click{" "}
            <K>↔ Make wider</K> to make it 700 wide, look it over, then Save. <K>Undo wider</K> puts it back.
          </li>
          <li>
            <K>Preview email</K> shows the full email the way it will go out, footer included.
          </li>
        </Bullets>
        <Tip>Keep important words in real text, not baked into a picture — some inboxes hide pictures until the reader taps &ldquo;show images&rdquo;, and real text is readable either way.</Tip>
        <p className="font-semibold text-neutral-100">Copies and old emails</p>
        <Bullets>
          <li>
            On the <K>Emails</K> tab, <K>Duplicate</K> makes a copy — a quick way to start next month&apos;s email from this one.
          </li>
          <li>
            <K>Remove</K> hides an email from the list (it asks twice first).
          </li>
          <li>
            <K>Status</K> (next to the email&apos;s name): <K>Draft</K>, <K>Ready</K> or <K>Sent</K>. An email switches to Sent by itself
            when it&apos;s sent to a list; you can also pick it yourself.
          </li>
        </Bullets>
      </>
    ),
  },
  {
    id: "library",
    title: "Creative Library — your images and files",
    who: "create",
    body: (
      <>
        <p>Everything you use in emails lives here: images, GIFs, Photoshop and Illustrator files, videos and PDFs (up to 50 MB each).</p>
        <Steps>
          <li>
            Open the <K>Creative Library</K> tab and drag files onto the dashed box (or click it to choose files).
          </li>
          <li>Images you add here show up in the designer&apos;s image picker in every email.</li>
          <li>Use the filters (Images, GIFs, Photoshop / Illustrator, Videos) and the search box to find things.</li>
          <li>
            Each file has <K>Copy link</K>, <K>Download</K> and <K>Delete</K>.
          </li>
        </Steps>
        <p className="font-semibold text-neutral-100">Photoshop (.psd) and Illustrator (.ai) files</p>
        <Bullets>
          <li>
            Email apps can only show regular pictures (PNG, JPG, GIF). When you upload a .psd or .ai, an email-ready PNG copy is made
            automatically and appears next to it, named &ldquo;(from Photoshop)&rdquo; or &ldquo;(from Illustrator)&rdquo;. Use that copy in the email.
          </li>
          <li>
            Files uploaded before this feature existed have a <K>Make email copy</K> link.
          </li>
          <li>
            If a copy can&apos;t be made, you&apos;ll see why. Usual fixes: save Photoshop files with <K>Maximize Compatibility</K> on and in{" "}
            <K>RGB</K> color (not CMYK); save Illustrator files with <K>Create PDF Compatible File</K> checked. Or just export a PNG.
          </li>
          <li>It&apos;s a flat picture copy — to change layers or text, edit in Photoshop/Illustrator and upload again.</li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Canva designs</p>
        <p>
          In Canva: <K>Share → Download</K>, pick PNG or JPG (or GIF for motion), then drag the file into the Creative Library. The{" "}
          <K>Bringing in Canva designs</K> box at the top of the Creative Library tab has the full steps.
        </p>
        <p className="font-semibold text-neutral-100">Sizes that work best</p>
        <Bullets>
          <li>
            Emails are <K>700 pixels wide</K>. Make full-width images about <K>1400 pixels wide</K> so they stay sharp on every screen.
          </li>
          <li>Keep each image under about 1 MB and GIFs under about 5 MB so the email loads fast.</li>
          <li>Videos can&apos;t play inside most email apps — use a GIF for motion, or an Ernie animation (it adds a &ldquo;Watch the video&rdquo; button).</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "folders",
    title: "Folders — keep a brand's emails and pictures together",
    who: "create",
    body: (
      <>
        <p>
          The <K>Folders</K> row sits above the emails and above the Creative Library. It&apos;s the same set of folders on both tabs, so
          an &ldquo;Oobli&rdquo; folder can hold the Oobli emails and the Oobli pictures.
        </p>
        <Bullets>
          <li>
            Click <K>+ New folder</K>, type a name, then <K>Add</K>.
          </li>
          <li>Click a folder to see only what&apos;s in it. <K>All</K> shows everything; <K>No folder</K> shows what isn&apos;t in one yet.</li>
          <li>
            To move an email or file, use the <K>📁 folder menu</K> on its card.
          </li>
          <li>
            While you&apos;re looking at a folder, <K>+ New email</K> and new uploads go straight into it. A duplicated email stays in the
            same folder as the original.
          </li>
          <li>
            With a folder open you can <K>Rename</K> it or <K>Delete folder</K>. Deleting a folder doesn&apos;t delete anything inside —
            those emails and files just go back to No folder.
          </li>
        </Bullets>
      </>
    ),
  },
  {
    id: "export",
    title: "Exporting an email — hand a design to someone outside FCB",
    who: "create",
    body: (
      <>
        <p>
          Use <K>Export</K> when another company (a distributor, a retailer, an outside designer) needs one of our emails to edit or send
          in their own tools. It&apos;s on every email card and in the designer&apos;s top bar.
        </p>
        <Bullets>
          <li>
            <K>Zip with pictures</K> — the best choice for handing off. You get a folder with <K>email.html</K>, an <K>images</K> folder
            with every picture the email uses, and a <K>README.txt</K> with the subject line, preview text and picture sizes. Send them
            the whole zip.
          </li>
          <li>
            <K>HTML only</K> — one file. The pictures stay linked to where they&apos;re stored online. Some email services prefer this.
          </li>
          <li>
            On a card, Export downloads the <strong>last saved</strong> version. In the designer, it downloads what&apos;s on your screen,
            saved or not.
          </li>
          <li>
            The FCB address + unsubscribe footer is <strong>not</strong> included — that&apos;s only added when we send. Their email
            service must add its own.
          </li>
          <li>
            They get the finished email as code, which any email tool or code editor can open. It won&apos;t open as drag-and-drop blocks
            in their tools — that only works here in Email Studio.
          </li>
          <li>
            An email with Ernie&apos;s gray &ldquo;Swap this picture&rdquo; boxes can&apos;t be exported — swap in real pictures first.
          </li>
        </Bullets>
      </>
    ),
  },
  {
    id: "ernie",
    title: "Using Ernie — chat, change the email, make pictures and animations",
    who: "create",
    body: (
      <>
        <p>
          In the email designer, click <K>✨ Ernie</K> (top right). A panel opens with five tabs. Pictures and animations Ernie makes are
          saved to the Creative Library automatically.
        </p>
        <p className="font-semibold text-neutral-100">Chat — talk with Ernie about the email</p>
        <Bullets>
          <li>
            Ernie sees the email that&apos;s open and whatever part you&apos;ve clicked on. Ask for subject lines, wording, feedback, or
            real FCB info (what&apos;s selling, new items).
          </li>
          <li>
            Ask him to change something and it lands right in the email — <K>Undo this change</K> puts it back. Ask for a picture and it
            shows in the chat with <K>Put it in the email</K>.
          </li>
          <li>
            Each email keeps its own chat — open the email again and it&apos;s still there. <K>New chat</K> starts over.
          </li>
          <li>Changes and pictures count toward the same monthly limits as the other tabs.</li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Edit email — Ernie works on the email itself</p>
        <Bullets>
          <li>
            Pick what Ernie works on: <K>The whole email</K>, <K>Just the selected part</K> (click a headline, section or button in the
            email first), or <K>Add a new section</K> (goes below what&apos;s selected, or at the end).
          </li>
          <li>
            Say what you want like you&apos;d tell a person: &ldquo;fix any typos&rdquo;, &ldquo;make this headline punchier&rdquo;,
            &ldquo;add a Find Our Beer button under the photo&rdquo;, &ldquo;make the background dark green&rdquo;. Then click{" "}
            <K>Ask Ernie</K> — usually 20 seconds to 2 minutes.
          </li>
          <li>
            <K>Copy a picture:</K> have a flyer or mockup (from Photoshop, Canva, anywhere)? Pick it from the Creative Library or{" "}
            <K>Upload a picture</K>, and Ernie rebuilds it as a real email — text you can edit, real buttons and colors. It&apos;s close, not
            pixel-perfect.
          </li>
          <li>
            Ernie can&apos;t cut photos out of a picture, so each photo spot becomes a gray <K>Swap this picture</K> box. Double-click each
            one and pick a picture (or make one on the Create tab). The email can&apos;t be tested or sent until they&apos;re all swapped.
          </li>
          <li>
            The change lands right in the email. Look it over, then <K>Save</K>. Not what you wanted? Click <K>Undo Ernie&apos;s change</K>.
          </li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Pictures and animations</p>
        <Bullets>
          <li>
            <K>Create:</K> describe the image, pick a <K>Shape</K> (wide banner, square, portrait…) and <K>Quality</K> (Standard is best for
            email), then click <K>Create image</K>. Takes about 15–40 seconds.
          </li>
          <li>
            <K>Edit picture:</K> pick an image from the library and say what should change (&ldquo;make the background a sunset&rdquo;). The original
            stays; you get a new copy.
          </li>
          <li>
            <K>Animate:</K> pick an image, describe the motion, choose 4–8 seconds. It takes 1–3 minutes — keep working, it shows up in the
            panel when done.
          </li>
        </Bullets>
        <p>
          When it&apos;s done: <K>Put it in the email</K> (lands right after whatever you have selected — or replaces the selected image),{" "}
          <K>Make changes to it</K>, or <K>Animate it</K>.
        </p>
        <p className="font-semibold text-neutral-100">Writing a good description</p>
        <Bullets>
          <li>Say the subject, setting, style, colors and mood: &ldquo;A frosty can of pumpkin ale on a rustic wooden bar, autumn leaves, warm evening light, photo style, no text.&rdquo;</li>
          <li>Ask for &ldquo;no text&rdquo; and add the words yourself in the email — AI lettering is often misspelled.</li>
          <li>Ernie won&apos;t make real people or other companies&apos; logos.</li>
          <li>For animations, describe movement: &ldquo;slow camera push in, condensation drips down the can, leaves drift past.&rdquo;</li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Cost and limits</p>
        <Bullets>
          <li>
            An email edit costs about 2–5¢. Each image costs about $0.13 (about $0.24 at the highest quality). An 8-second animation is
            roughly $3.
          </li>
          <li>
            There&apos;s a monthly limit of <K>300 email edits</K>, <K>100 images</K> and <K>10 animations</K>. The top of the Ernie panel shows how many are used and
            the cost so far. It resets on the 1st.
          </li>
          <li>Only ask for what you&apos;ll use — a few good tries beats a dozen variations.</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "rules",
    title: "Rules every email has to follow",
    who: "create",
    body: (
      <Bullets>
        <li>The FCB address and Unsubscribe link are added at the bottom automatically — don&apos;t add a second one, and never hide it.</li>
        <li>Subject lines have to be honest about what&apos;s in the email.</li>
        <li>It&apos;s beer: don&apos;t use anyone who looks under 21, and don&apos;t aim anything at people under 21.</li>
        <li>Only use images FCB owns or made (your own work, Ernie, Canva with FCB&apos;s account) — not pictures pulled off the internet.</li>
        <li>
          Always <K>Send me a test</K> and check it on a phone before marking an email <K>Ready</K>.
        </li>
      </Bullets>
    ),
  },
  {
    id: "audience",
    title: "Picking who gets an email",
    who: "send",
    body: (
      <>
        <p>
          The <K>Audience</K> tab holds your lists and the Do Not Email list. You choose who gets each email when you send it.
        </p>
        <Bullets>
          <li>
            <K>Account contacts</K> come straight from Accounts — anyone with an email on file. When sending, you can narrow by distributor,
            on/off premise, and how recently they bought from us.
          </li>
          <li>
            <K>Import from Mailchimp:</K> in Mailchimp, Audience → All contacts → Export Audience. Import the <K>subscribed</K> file as a new
            list, and the <K>unsubscribed</K> and <K>cleaned</K> files into Do Not Email so those people are never emailed.
          </li>
          <li>
            <K>New list from pasted addresses</K> — paste emails separated by commas or new lines.
          </li>
          <li>
            <K>Do Not Email</K> — people here are always left out. Unsubscribes are added automatically. Nobody can be removed from it in the
            app (an unsubscribe has to stay honored).
          </li>
        </Bullets>
      </>
    ),
  },
  {
    id: "sending",
    title: "Sending an email",
    who: "send",
    body: (
      <>
        <Steps>
          <li>
            Open an email marked <K>Ready</K> on the Emails tab and click <K>Send…</K> (top right of the designer).
          </li>
          <li>Pick who gets it: account contacts (with filters), any lists, and extra addresses. The big number shows exactly how many people.</li>
          <li>
            Click <K>Show who&apos;s included</K> to spot-check the list.
          </li>
          <li>
            Check the <K>From name</K> (default &ldquo;Full Circle Brewing&rdquo;) and where <K>replies</K> go (default ernie@fullcirclebrewing.com).
          </li>
          <li>
            Choose <K>Send now</K> or <K>Schedule</K> (up to 60 days ahead).
          </li>
          <li>
            Tick <K>I sent myself a test and it looks right</K>, then click Send.
          </li>
        </Steps>
        <p className="font-semibold text-neutral-100">How it goes out</p>
        <Bullets>
          <li>Emails go out from ernie@fullcirclebrewing.com a few at a time, 7am–6pm Pacific, up to 1,800 a day.</li>
          <li>Bigger sends finish over several days on their own — the Send box tells you how many days before you send.</li>
          <li>Anyone who unsubscribes partway through is skipped automatically.</li>
        </Bullets>
        <Tip>Hold off on very large sends until the company email security setting (DKIM) is turned on — it helps emails land in inboxes instead of spam.</Tip>
      </>
    ),
  },
  {
    id: "results",
    title: "Reading the results",
    who: "send",
    body: (
      <>
        <p>
          The <K>Sent</K> tab lists every email sent or scheduled. The line at the top shows how many went out today out of the 1,800 limit.
        </p>
        <Bullets>
          <li>
            <K>Sent</K> — handed off to email so far. <K>Waiting</K> — still in line (goes out over the coming hours/days).
          </li>
          <li>
            <K>Opened</K> — approximate. Some email apps count every email as opened; some block pictures so opens never show.
          </li>
          <li>
            <K>Clicked</K> — people who clicked a link. The most reliable sign of interest.
          </li>
          <li>
            <K>Unsubscribed</K> — they&apos;re on Do Not Email now and won&apos;t get future emails. Click the number to see who unsubscribed (account, contact, email and when). Click a <K>Recipients</K> number to see every account that email went to, and <K>Export</K> the list.
          </li>
          <li>
            <K>Pause</K>, <K>Resume</K> and <K>Cancel</K> work on any email that&apos;s still going out. Cancel skips everyone still waiting
            (it asks twice).
          </li>
        </Bullets>
        <p className="font-semibold text-neutral-100">Bounced emails</p>
        <p>
          Addresses that don&apos;t exist anymore come back as &ldquo;delivery failed&rdquo; emails in the ernie@fullcirclebrewing.com inbox. Add
          those addresses on the Audience tab under <K>Add to do-not-email</K> so they&apos;re skipped next time — lots of bounces can hurt
          where our emails land.
        </p>
      </>
    ),
  },
];

/** The guide. compact = the narrow "?" side panel in the designer. */
export default function EmailStudioGuide({ compact = false, initialOpen = "quick-start" }: { compact?: boolean; initialOpen?: string }) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const group = (who: "create" | "send", heading: string, sub: string) => (
    <div className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">{heading}</h2>
        <p className="text-xs text-neutral-500">{sub}</p>
      </div>
      {GUIDE_SECTIONS.filter((s) => s.who === who).map((s) => (
        <div key={s.id} id={`guide-${s.id}`} className="rounded-xl border border-neutral-800 bg-neutral-900/40">
          <button
            type="button"
            onClick={() => setOpen((o) => (o === s.id ? null : s.id))}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            aria-expanded={open === s.id}
          >
            <span className="font-semibold text-neutral-100">{s.title}</span>
            <span className="shrink-0 text-xs text-neutral-500">{open === s.id ? "Hide" : "Show"}</span>
          </button>
          {open === s.id && <div className="space-y-3 border-t border-neutral-800 px-4 py-3 text-sm leading-relaxed text-neutral-300">{s.body}</div>}
        </div>
      ))}
    </div>
  );
  return (
    <div className={compact ? "space-y-5" : "max-w-3xl space-y-6"}>
      {group("create", "Creating emails", "Designing, images, Ernie, and marking emails Ready.")}
      {group("send", "For whoever sends", "Choosing who gets an email, sending it, and reading the results.")}
    </div>
  );
}
