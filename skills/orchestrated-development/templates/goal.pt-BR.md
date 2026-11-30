---
kind: ticket | project | epic | parent-ticket
ticket: <TICKET ou id do projeto>
title: <título>
url: <URL do ticket, projeto ou épico>
source: <de onde vem o goal: descrição do ticket, descrição do projeto>
design: none | adjust | new
status: planning
updated: <date +%FT%T%z>
plan: "[[plan]]"
---

# Linha de chegada · [<TICKET>](<url>)

## 01 Requisitos

O que o ticket quer. Sem prova aqui: a prova fica nos critérios.

### Funcionais

- **RF1** <um comportamento, em palavras de produto>. ^rf1

### Não funcionais

- **RNF1** <qualidade: desempenho, segurança, acessibilidade, compatibilidade>. ^rnf1

## 02 Critérios de aceite

Cada critério aponta um requisito e diz onde fica a sua linha de chegada.

| ID | Req. | Critério · dado, quando, então | Linha de chegada · prova e valor | Quem prova |
| --- | --- | --- | --- | --- |
| AC1 | [[#^rf1\|RF1]] | Dado <estado>, quando <ação>, então <resultado> | <o que se mede> **= <valor que passa>** | TDD \| Verifier \| Revisão |

> [!note] Regras
> **Linha de chegada** = o que se mede, o valor que passa e quem mede. Sem número ou sem dono, o critério volta para o Lead.
> **Cobertura**: todo requisito tem pelo menos um critério.

## 03 Obstáculos

O que não fazer. A revisão do diff checa cada um.

> [!warning] Fora do escopo
> Pedido válido, mas não deste ticket.
> - <item>

> [!danger] Abordagem proibida
> Como não resolver, e por quê.
> - <item>: <por quê>

> [!danger] Área proibida
> Onde o diff não pode tocar.
> - `<caminho ou módulo>`

> [!success] Chegou quando
> Todo critério tem a prova no valor que passa e nenhum obstáculo foi cruzado.
