---
ticket: CTO-olympus
title: Pedidos do CTO · olympus
type: cto
space: sp0a1b2c3d4e5f60718293a4b5c6d7e8f9
repo: ~/www/olympus
status: blocked
updated: 2026-12-02T12:43:50-0300
---

## Precisa de você

- 2026-12-02T10:05:00-0300 · a1 · deploy · aprovar o deploy da release 0.0.36 do notification-service no CircleCI · https://app.circleci.com/pipelines/github/example-org/notification-service/36
  - Por quê: a release leva a Tag do tipo de e-mail para produção.
  - Recomendação: aprovar agora; o CI está verde.
- 2026-12-02T11:15:38-0300 · a3 · decision · Remove SendGrid (APO-6557): abrir ticket de follow-up dos 68% de depósitos sem sale_payment? · https://github.com/example-org/olympus/pull/5463
  - Por quê: 68% dos depósitos não têm sale_payment, então não sai o e-mail de depósito pago.
  - Recomendação: abrir um ticket separado; não bloqueia o P11.
  - Depois da resposta: eu abro o ticket no Linear e te mando o link.

## Respondidos

- 2026-12-02T10:50:00-0300 · a2 · question · a fala do TL vale como o OK do Marketing para o P11 (APO-9302)? · https://github.com/example-org/olympus/pull/7302
  - Por quê: o P11 precisa do OK do Marketing, e só o TL respondeu.
  - Recomendação: aceitar a fala do TL como o OK.
  - Depois da resposta: eu libero o P11 para o Lead.
  - Resposta: 2026-12-02T12:20:00-0300 · sim, a fala do TL vale como o OK

## Log

- 2026-11-29T09:00:00-0300 needs_you: staging credentials for APO-9302
- 2026-11-29T09:30:00-0300 answered: credentials sent by Lucas
- 2026-12-01T15:00:00-0300 needs_you a5: rodar o backfill dos depósitos?
- 2026-12-01T15:30:00-0300 answered a5: pode rodar
- 2026-12-02T10:05:00-0300 needs_you a1: deploy da 0.0.36 do notification-service
- 2026-12-02T10:50:00-0300 needs_you a2: a fala do TL vale como o OK do Marketing para o P11?
- 2026-12-02T11:15:38-0300 needs_you a3: follow-up dos 68% de depósitos sem sale_payment
- 2026-12-02T12:20:00-0300 answered a2: o TL vale como OK do Marketing
- 2026-12-02T12:43:50-0300 answered a9: an answer whose needs_you line is not in the file
