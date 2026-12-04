# jidoka

## Anonymized data only

This repository is public. Never put real data from the user's work in it,
and never in the Paper file `jidoka`. This covers:

- examples in skills, agents, README and INSTALL;
- test fixtures, test assertions and code comments;
- commit messages and pull requests;
- the dashboard's Paper designs, screenshots and mock data.

Real data is: company, client and repository names; people's names, logins,
emails and home paths; real ticket ids, PR numbers and URLs; internal
service, table and server names; the vendors a project uses; and the content
of real conversations, tickets or terminal screens.

Use the fictional names already in the repository, the same name for the
same thing everywhere:

- company `acme`, GitHub org `example-org` or `acme-io`, ticket prefix `ACM`;
- CTO repositories `app-alfa`, `app-beta`, `app-gama`;
- user `Alex`, home `/Users/dev`, email `dev@example.com`;
- services `mail-service`, `billing-service`; email vendors `MailRelay`,
  `SendHub`, `Herald`.

Public tools that the code itself supports (GitHub, Linear, CircleCI,
CodeRabbit, Tailscale, Herdr) keep their names.

When you turn real material into a fixture (a terminal screen, a
`state.md`, a transcript), anonymize it before you commit it. Some tests
depend on the alphabetical order of names: when you replace names, keep
their order.
