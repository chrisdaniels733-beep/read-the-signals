# Privacy Policy — DRAFT

*Draft prepared 2026-12-16 for the Account Signal Checker public launch. **This is a draft, not a published policy. It needs legal/privacy review before launch** (spec §7.3(e)), and every claim in it must be literally true of the production architecture before it is published. Bracketed items [like this] are filled in at launch.*

---

## Privacy Policy for [Read the Signals]

Last updated: [date]

The short version: **we don't keep your screenshots, we don't keep a list of checked accounts, and we don't sell data.** This policy explains the details.

### 1. What happens to screenshots you upload

- Screenshots are sent to our server over an encrypted connection (HTTPS) and processed **in memory** to extract the visible profile fields (username, counts, bio text, and similar) and generate your report.
- **Screenshots are deleted immediately after extraction.** If processing fails, a screenshot may be retained briefly for failure recovery, with a **hard cap of 24 hours**, then purged.
- Location and device metadata (EXIF) is stripped on upload. We do not retain location data from your screenshots.
- We never publish, share, or host your uploads publicly.

Please don't upload screenshots containing sensitive personal information (passwords, financial details, private messages, images of minors). The tool is designed for public profile surfaces.

### 2. What we do not store

- **No database of checked accounts.** We do not store the usernames, profiles, or reports of accounts you check, and there is no way to look up whether an account was checked before.
- We do not store your reports by default. [If saved reports are offered on a paid plan in the future: saved reports are your data, stored only at your request, deletable by you at any time, and never aggregated into any list.]
- We do not attempt to identify who operates a checked account, and we do not build profiles of checked accounts or of you.

### 3. What we do store, and why

- **Rate-limit counters:** counts of checks per IP address / device, kept only as long as needed to enforce daily limits (typically 24 hours), so the free tier stays free and abuse can't run up costs.
- **Aggregate, anonymized statistics:** counts such as total checks per day and distribution of report bands, used to operate and improve the rubric. These cannot be reconstructed to identify any account or person.
- **Operational logs:** standard server logs (timestamps, error codes) kept for security and debugging for [30] days, then deleted. Logs do not contain screenshot contents or checked usernames.
- **[Account and billing data, only if you create a paid account in the future:** email address, check counts, and payment details handled by our payment processor. We never see or store full card numbers.]

### 4. Third-party processors

To run the Service, data passes through a small number of providers, each only for its function:

- **Hosting/infrastructure:** [Cloudflare] — serves the site and API, provides bot protection (Turnstile) and rate limiting. Turnstile analyzes browser characteristics to distinguish humans from bots; see Cloudflare's privacy policy.
- **Vision/AI extraction:** [provider name] — receives the screenshot (in memory, over HTTPS) to extract visible fields and help draft the report summary. [Confirm and state the provider's retention/training terms here before launch — e.g., API inputs not used for training, retention period X.]
- **[Payment processor, if paid plans launch:** name.]

We do not sell personal information. We do not share data with advertisers. We do not use your screenshots to train our own models.

### 5. Cookies

We use only functional storage: a first-party cookie/local-storage counter to enforce the daily free-check limit, and bot-protection cookies set by [Cloudflare Turnstile]. No advertising or cross-site tracking cookies. [If analytics are added later, name the tool here and keep it privacy-respecting / cookieless.]

### 6. Your rights

Because we store so little, most privacy rights are satisfied by design: there is no checked-account record to access or delete. For any account/billing data we hold about you (paid plans), you may request access, correction, or deletion by contacting [contact email]. Depending on where you live (e.g., EU/UK GDPR, California CCPA/CPRA), you may have additional rights, including objection and portability; contact us and we will honor applicable rights. We do not sell or share personal information as defined by the CCPA/CPRA.

### 7. Children

The Service is not directed at children under 13, and we do not knowingly collect their information.

### 8. Security

Data in transit is encrypted (HTTPS). Screenshots exist only in memory during processing. Access to operational systems is limited to [the operator]. No system is perfectly secure; if a breach affecting your data occurs, we will notify affected users as required by law.

### 9. Changes and contact

Material changes will be posted here with a new date. Questions about privacy: [contact email]. Operator: [operator legal name, address if required].

---

*Drafting notes for legal review (remove before publishing): verify every retention claim against the production architecture (deletion actually happens, logs contain no usernames); confirm vision-provider data terms (training use, retention, subprocessors) and name them accurately; GDPR lawful-basis + processor agreements if EU users are served; CCPA/CPRA notice requirements; children's privacy (COPPA) posture; whether aggregate stats are truly non-reconstructable.*
