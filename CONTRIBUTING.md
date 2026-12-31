# Como contribuir

Toda ajuda conta, e boa parte dela não precisa de programação.

> [!IMPORTANT]
> Use só dados inventados em pedidos, fotos, testes e exemplos. Nunca mande nome de fazenda, pessoa ou comprador, preço combinado de verdade, senha nem código de acesso.

## Sem programar

- [Experimente em um computador](docs/experimentar.md) e conte em que passo você parou.
- Diga que palavra da tela não faz sentido na sua região.
- Revise o inglês ou o espanhol. Ainda falta alguém que fale essas línguas desde criança.
- Conte o que uma fazenda da sua região precisa e o sistema não faz.

Abra uma [issue](https://github.com/TozatoRodrigo/fazenda-diaria-aberto/issues) com três coisas: o que você fez, o que esperava e o que aconteceu. Uma foto da tela ajuda, desde que só mostre dado inventado.

Achou uma falha de segurança? Não abra issue com os detalhes. Siga o [aviso de segurança](SECURITY.md).

## Programando

1. Para mudança grande, abra antes uma issue e combine a ideia.
2. No GitHub, toque em **Fork** e faça a mudança em um ramo seu.
3. Mude uma coisa por vez e traga o teste dela.
4. Rode as verificações abaixo.
5. Abra um pull request. Diga o que muda para quem usa e o que você não testou.

Toda contribuição passa por revisão de código, teste e segurança. Ninguém junta direto. A resposta depende da disponibilidade de quem cuida do projeto.

O que você envia entra com a mesma licença [MIT](LICENSE). Mande só o que é seu ou o que tem licença que permita isso, e diga de onde veio.

### Preparar

Siga os passos 1 a 5 de [Experimentar em um computador](docs/experimentar.md), usando `git clone` no lugar do ZIP. Depois, uma vez por terminal:

```sh
export APP_ROLE=app
```

O `APP_ROLE` é obrigatório quando a pasta não se chama `app`.

### Verificar

Antes, pare o `pnpm subir` com **Ctrl + C**: os dois comandos abaixo montam o sistema de novo, na pasta que ele está usando.

```sh
pnpm verificar
```

Confere o contrato, os tipos, o estilo e os testes, e monta o sistema. Os testes rodam um arquivo por vez e podem passar de 10 minutos. Enquanto trabalha, rode só a parte que mudou, como em `pnpm test web/`, `pnpm test api/` ou `pnpm test infra/`.

```sh
pnpm e2e
```

Abre o navegador e percorre as telas. Precisa do Chromium em `/usr/bin/chromium` e demora mais. Para rodar um teste só, ponha o nome do arquivo no fim, como em `pnpm e2e e2e/base.spec.ts`.

### Mapa das pastas

| Pasta | O que há nela |
| --- | --- |
| `api/` | O servidor e as regras da fazenda: contas, anotações, lotes, gastos, preços, vendas e fechamento do dia |
| `api/migrations/` | As mudanças do banco de dados, em ordem |
| `web/` | As telas, os textos nas três línguas e a fila que guarda anotações sem sinal |
| `web/public/` | Desenhos e fontes |
| `web/words/` | As listas de palavras usadas para sortear a frase do aparelho |
| `contrato/` | O contrato entre as telas e o servidor (`openapi.yaml`) e os tipos gerados a partir dele |
| `infra/` | O que liga o sistema: configuração, endereço local e banco de dados |
| `e2e/` | Os testes que abrem o navegador |
| `docs/` | Os guias para quem usa |

Os testes menores ficam ao lado do arquivo que testam, com `.test` no nome.

### Combinados do código

- Mudou `contrato/openapi.yaml`? Rode `pnpm contrato` e envie junto os tipos gerados. Não edite `contrato/generated.d.ts` à mão.
- A regra de negócio fica em `api/`. A tela mostra, e não decide.
- Texto novo de tela entra nas três línguas, nos arquivos com `.text` no nome.
- Tudo tem de funcionar com teclado e em tela de 390 px de largura.
- Nunca envie a pasta `.pg/`: ela guarda senhas e o banco de dados local.
