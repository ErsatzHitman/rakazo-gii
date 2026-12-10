# GII Atlas product review

Atlas employees use their organization's server, sign-in and Space invitations. Model connections, provider usage, approval rules, device permissions and bot spending limits support work on that server.

## Removed from the employee experience

| Area | Change |
| --- | --- |
| Account and onboarding | Removed retail plan selection, trials, paywalls, credit purchases and codes, referral gifts, signup questionnaires and upgrade prompts on web, desktop and mobile. |
| Administration and background work | Retired the retail checkout and account-management endpoints, payment webhook, referral attribution and plan-driven emails. Legacy financial records remain available for reconciliation. Operators can stop an existing subscription or refund a charge. |
| First launch and discovery | Desktop setup opens on the organization server option. Removed pricing, affiliate and purchase links from the built-in site and account documentation. |

## Decisions for GII

These features are retained pending a decision.

| Feature | What it does | Decision |
| --- | --- | --- |
| Self-registration | Operators can open signup, use an allowlist or onboard through company identity and invitations. A pilot may need self-registration. | Should employees join only through SSO, directory provisioning or an invitation? |
| Personal model connections | Employees can connect a model-provider account or API key. This can support specialized teams with their own providers. | Allow personal connections, or require organization-managed credentials? |
| Bot wallets and paid services | A bot can make approved purchases against a connected wallet or call a metered service. Spending limits and transaction history give the owner control. | Which teams, if any, should be able to spend through Atlas? |
| External page sharing | People can share a page with named reviewers or make it accessible by link. External review can help with contractors and partners. | Allow links, require named reviewers, or keep pages internal? |
| Employee-installed plugins and skills | Teams can bring in tools from repositories and catalogs, including internal integrations. | Permit employee installation and catalog submissions, or use an IT-approved catalog? |
| Personal messaging channels | Bots can work in channels such as WhatsApp and Telegram alongside corporate chat. Field teams may rely on these channels. | Which channels should GII support? |
| Optional analytics and welcome email | A configured deployment can collect product usage events and send a welcome message. These can help with rollout, and either may duplicate existing IT tools. | Enable either for employees, or handle onboarding and reporting through GII's existing systems? |
| Local installations and employee-created workspaces | People can run the app on their own computer and create separate organizations or private Spaces for projects. | Allow independent installations and organizations, or provision them centrally? Are private Spaces needed inside the company deployment? |
| Public site and distribution links | The standalone site includes upstream community resources, public app downloads and marketing content. These can help self-hosting teams but send employees outside company-managed channels. | Keep this site available, or replace it with internal distribution and support? |
