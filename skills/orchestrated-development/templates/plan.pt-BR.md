---
kind: ticket | project | epic | parent-ticket
ticket: <TICKET ou id do projeto>
title: <título>
url: <URL>
status: plan_ready
updated: <date +%FT%T%z>
goal: "[[goal]]"
---

# Plano · [<TICKET>](<url>)

## A · Resumo para você

### 1. O problema

<duas a quatro frases: o que falta hoje, para quem, o efeito. Palavras de produto.>

### 2. O que o ticket pede

<quem escreveu e o que pede, perto das palavras dele, em bullets. Diga quando não propõe solução.>

### 3. O que vamos fazer

- <dois a cinco bullets>

<"Igual ao ticket", ou cada diferença e por quê.>

### 4. Antes e depois

| O quê | Hoje | Depois |
| --- | --- | --- |
| <tela, arquivo ou comportamento> | <hoje> | <depois> |

### 5. Decisões para você

> [!question] <decisão>
> <contexto>
> **Recomendo:** <recomendação>

<Ou "Nenhuma".>

### 6. Linha de chegada

| ID | Req. | Chegada | Quem prova |
| --- | --- | --- | --- |
| [[goal#02 Critérios de aceite\|AC1]] | [[goal#^rf1\|RF1]] | <prova = valor> | <quem> |

<n critérios, n requisitos cobertos.>

> [!danger] Obstáculos
> Fora: <…> · Proibido: <…> · Não toca: <…>

### Mudanças no goal

<Só quando o código mudou o goal: cada RF, RNF, AC ou obstáculo novo ou mudado, marcado com 🆕 no goal.md, e por quê. Senão, omita este título.>

---

## B · Tickets

<Só no plano de um projeto, de um épico ou de um ticket dividido em tickets. Omita no plano de um ticket só.>

| # | O quê | Repo | Fecha | Depende de | Status |
| --- | --- | --- | --- | --- | --- |
| P1 | <título> | `<repo>` | [[goal#02 Critérios de aceite\|AC1, AC2]] | — | 📝 proposto |

### Desvios

<Tickets que saíram do plano aprovado escrevem aqui, um callout cada.>

---

## C · Plano técnico

### T1 · Arquivos antes × depois
### T2 · Módulos
<Módulo de API (o contrato que os outros chamam) × módulo de implementação.>
### T3 · Contratos
### T4 · Testes, por critério
<Rede de segurança do código que muda; cada teste novo diz o AC que prova.>
### T5 · Bordas e falhas
### T6 · Suposições
### T7 · Validação
### T8 · Riscos e worktree

<Toda seção aparece, nesta ordem. Seção vazia diz "Nada".>
