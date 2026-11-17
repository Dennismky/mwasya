/**
 * Settings → Setup guide: how a mentor takes a site from a new account to a live, deployed site, in a formal,
 * numbered (academic) format. Read-only: it is part of the app, so mentors can read it but nobody edits it here.
 * EDIT HERE: the guide's wording (keep the card names in step with STEP_LABEL in src/shared/siteSteps.ts).
 */
export function SetupGuide() {
  return (
    <section className="card sg" aria-label="Setup guide">
      <details>
        <summary>
          <span className="stack" style={{ gap: 2 }}>
            <h2>Setup guide</h2>
            <span className="hint">From a new account to a fully deployed trading site</span>
          </span>
          <span className="badge badge-blue">Read only</span>
        </summary>

        <article className="sg-body">
          <p className="sg-abstract"><b>Abstract.</b> This guide sets out the procedure by which a mentor establishes a branded trading site on Mwasya.
            The procedure comprises three stages: the creation of a Mwasya account, the configuration of the site across eleven sequential cards,
            and the registration of a Deriv application through which clients authenticate. Successful completion yields a publicly accessible site
            on which clients trade through the mentor's own Deriv application, with the markup on each trade accruing to the mentor.</p>

          <h3>1. Introduction</h3>
          <p>Mwasya enables a mentor to publish a trading site under the mentor's own name, logo and colours. Clients log in with their Deriv
            accounts through a Deriv application that the mentor registers. This guide is intended for mentors setting up a site for the first
            time and assumes no technical background. The approximate time required is fifteen minutes.</p>

          <h3>2. Prerequisites</h3>
          <p>Before commencing, the mentor should have the following:</p>
          <ol className="sg-list">
            <li>a full name and an email address;</li>
            <li>a site name, for example <i>Top Trades</i>;</li>
            <li>an address word in lowercase letters without spaces, for example <i>toptrades</i>, which yields the address <span className="mono">toptrades.mwasya.site</span>;</li>
            <li>a square logo image (optional); and</li>
            <li>the email address and password of a Deriv account.</li>
          </ol>

          <h3>3. Procedure</h3>

          <h4>3.1 Creation of the Mwasya account</h4>
          <ol className="sg-list">
            <li>Open the invitation link provided by the inviting mentor (<span className="mono">mwasya.site/?invite=…</span>). The link, rather than the bare address, places the new account under the inviter.</li>
            <li>Enter the full name and email address, then select <b>Create account</b>.</li>
            <li>Log in on the Deriv page that follows, then select <b>Allow</b>. The browser returns to Mwasya, on the <b>Overview</b> page.</li>
          </ol>

          <h4>3.2 Configuration of the site</h4>
          <p>From the menu, select <b>Sites</b>, then <b>Start building</b> (or <b>+ New site</b> where a site already exists). Configuration proceeds
            through eleven cards, presented one at a time. The arrow <b>›</b> advances to the next card and <b>‹</b> returns to the previous one; work
            is saved on each move. The row of indicators at the top shows green for a completed card and red for an incomplete one.</p>
          <div className="sg-table">
            <table className="table">
              <thead><tr><th>Card</th><th>Title</th><th>Action required</th></tr></thead>
              <tbody>
                <tr><td>1</td><td>Name</td><td>Enter the site name and select <b>Create my site</b>.</td></tr>
                <tr><td>2</td><td>Address</td><td>Enter the address word.</td></tr>
                <tr><td>3</td><td>Tabs</td><td>Select the features available to clients; at least one is required.</td></tr>
                <tr><td>4</td><td>Logo</td><td>Upload the logo and, optionally, a tagline.</td></tr>
                <tr><td>5</td><td>Design</td><td>Select a design, a layout and the phone menu style.</td></tr>
                <tr><td>6</td><td>Colours</td><td>Select the brand colour and a dark or light appearance.</td></tr>
                <tr><td>7</td><td>Free bots</td><td>Select the bots offered to clients free of charge.</td></tr>
                <tr><td>8</td><td>Deriv app</td><td>Register the Deriv application and enter its App ID (Section 3.3).</td></tr>
                <tr><td>9</td><td>Domain</td><td>Optionally connect an owned domain (Section 3.4).</td></tr>
                <tr><td>10</td><td>Socials</td><td>Enter social media links; any may be left blank.</td></tr>
                <tr><td>11</td><td>Deploy</td><td>Resolve any outstanding items, then select <b>Deploy site</b>.</td></tr>
              </tbody>
            </table>
          </div>

          <h4>3.3 Registration of the Deriv application (Card 8)</h4>
          <p>Card 8 is the most consequential step, since clients cannot log in until it is complete. It is performed in two browser tabs,
            with the Mwasya tab kept open throughout, and consists of three parts.</p>
          <p><b>Part 1: Access to Deriv.</b> On Card 8, select <b>Open developers.deriv.com</b>. Log in with the Deriv account, open
            <b> Registered apps</b> (labelled <b>Manage applications</b> in some versions), and select <b>Register a new application</b>.</p>
          <p><b>Part 2: Transfer of values.</b> Each value is copied from Mwasya with its copy button (a small copy icon on phones) and pasted into
            the corresponding field on Deriv. Values must be pasted rather than typed, since the redirect URI must match exactly.</p>
          <div className="sg-table">
            <table className="table">
              <thead><tr><th>Field on Deriv</th><th>Source on Mwasya</th><th>Example</th></tr></thead>
              <tbody>
                <tr><td>App name</td><td>App name (copy)</td><td>Top Trades</td></tr>
                <tr><td>Website URL</td><td>Website URL (copy)</td><td className="mono">https://toptrades.mwasya.site</td></tr>
                <tr><td>Redirect URI</td><td>Redirect URI (copy)</td><td className="mono">https://toptrades.mwasya.site/callback</td></tr>
                <tr><td>Scopes</td><td>None; select <b>trade</b> only</td><td>trade</td></tr>
                <tr><td>Logo</td><td>None; upload the logo (optional)</td><td>—</td></tr>
                <tr><td>Markup</td><td>The markup slider; enter the same figure if Deriv requests one</td><td>1%</td></tr>
              </tbody>
            </table>
          </div>
          <p>Then select <b>Register</b> on Deriv and copy the <b>App ID</b> that Deriv issues.</p>
          <p><b>Part 3: Return to Mwasya.</b> Paste the App ID into the field provided and select <b>›</b>. The Deriv app indicator turns green
            when the step is complete.</p>

          <h4>3.4 Connection of an owned domain (optional)</h4>
          <ol className="sg-list">
            <li>On Card 9, select <b>I already own one</b>, enter the domain and select <b>Connect</b>.</li>
            <li>At the domain registrar (for example Namecheap, GoDaddy or Truehost), open the DNS settings and add each record shown, copying its type, host and value exactly.</li>
            <li>On Deriv, add <span className="mono">https://&lt;domain&gt;/callback</span> as a second redirect URI, retaining the first.</li>
            <li>Select <b>Check again</b> at intervals of a few minutes until Mwasya reports that the site is live at the domain. The domain should not be shared before this confirmation.</li>
          </ol>

          <h3>4. Verification and distribution</h3>
          <p>Once deployed, the site should be verified before it is shared. The mentor opens the site, logs in with Deriv, switches to a Demo
            account and runs a bot for one minute. The site then appears on the Overview page with an <b>Open</b> link and a copy button, from which the
            client link is distributed. A site that is not yet complete appears without a link, together with a statement of what remains outstanding.</p>

          <h3>5. Delegation to further mentors</h3>
          <p>A mentor may bring further mentors into the network. From <b>Network</b>, under <b>Invite links</b>, the mentor selects <b>+ New link</b>,
            copies the link and sends it to the new mentor; each link remains valid for ninety days or one hundred sign-ups. The new mentor then follows
            this guide using the new mentor's own Deriv account. Each mentor therefore registers and configures a separate Deriv application, and the
            markup on that mentor's clients accrues to that mentor. A mentor cannot configure the Deriv application of another mentor's site. A mentor
            who wishes to operate a site on another person's behalf, with the markup accruing to the mentor's own Deriv account, should instead create
            that site in the mentor's own account and register a second Deriv application for it.</p>

          <h3>6. Troubleshooting</h3>
          <div className="sg-table">
            <table className="table">
              <thead><tr><th>Observation</th><th>Probable cause and remedy</th></tr></thead>
              <tbody>
                <tr><td>Clients cannot log in, or Deriv reports an error after login</td><td>The redirect URI on Deriv does not match. Copy it again from Card 8 and paste it on Deriv.</td></tr>
                <tr><td>An indicator remains red</td><td>A required item is missing; select the indicator to see which.</td></tr>
                <tr><td>The site has no link on Overview</td><td>The site is incomplete; select <b>Finish setup</b>.</td></tr>
                <tr><td>The owned domain is not live</td><td>The DNS records do not yet match or have not propagated; check them and select <b>Check again</b> later.</td></tr>
              </tbody>
            </table>
          </div>

          <h3>7. Conclusion</h3>
          <p>Following the procedure above, a mentor progresses from a new account to a deployed site on which clients trade through the mentor's
            own Deriv application. Any matter not resolved by this guide may be raised through the <b>Support</b> page.</p>
        </article>
      </details>
    </section>
  );
}
