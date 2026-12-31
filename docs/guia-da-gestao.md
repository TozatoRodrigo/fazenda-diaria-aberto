# Guia da gestão

Para quem administra a fazenda: confere o que a equipe anotou, acompanha saldos e contas e compara propostas antes de vender. Para quem só anota, veja o [guia da equipe](guia-da-equipe.md).

> [!WARNING]
> Sistema em construção. Use só dados inventados e não decida nenhuma venda de verdade por ele. Esta versão só abre no computador onde foi instalada.

Para ligar o sistema e ver as contas de exemplo, siga [Experimentar em um computador](experimentar.md).

## A ideia em quatro passos

1. A equipe **anota**.
2. A gestão **confere**. Só depois disso o número entra no saldo e nas contas.
3. A gestão **compara** as propostas com o que há de verdade para vender.
4. No fim do dia, a gestão **fecha o dia**.

Nada muda em silêncio: correção pede motivo, e o que estava antes fica no histórico.

## Entrar

A gestão entra com **Identificação**, **Senha** e o **Código da gestão**, de seis números, que muda a cada 30 segundos. Cada código vale uma vez.

A gestão também pode anotar, com ou sem sinal, como mostra o [guia da equipe](guia-da-equipe.md).

## Hoje

![Tela Hoje da gestão no computador, com previsão simulada, Anotação livre, situação do dia, café livre para venda e a última anotação](telas/gestao-hoje.png)

É o resumo do dia. Mostra o que falta resolver, as contas que vencem, os custos por atividade, o leite entregue e o café que dá para vender. Daqui você vai para todas as outras telas.

## Conferir o que chegou

![Tela Conferir, com o que foi anotado, quem anotou e as decisões possíveis](telas/gestao-conferir.png)

Abra **Pendências** e escolha um registro. Você pode:

| Decisão | Quando usar |
| --- | --- |
| **Aprovar** | Está certo. |
| **Devolver** | Falta algo ou está estranho. Você escolhe o motivo, e quem anotou corrige. |
| **Corrigir com motivo** | Você mesmo sabe o número certo. |
| **Ligar ao original** | É repetido. Só o original conta. |

## Lotes e saldo

![Tela de um lote de café, com o saldo físico, reservado e livre](telas/gestao-lote.png)

Um lote é o que você quer acompanhar separado: um tanque de leite, um café, um grupo de animais.

1. Em **Lotes**, toque em **Abrir lote**.
2. Escolha o que há nele e dê um nome. A equipe vê esse nome, então não escreva preço nem comprador.
3. Informe quanto havia no começo do dia da contagem, ou escolha **Informar depois**.

O saldo tem três números:

- **Físico**: o que está lá.
- **Reservado**: o que já foi prometido em uma venda.
- **Livre**: o que ainda dá para vender.

Perda, saída, acerto de contagem ou passagem de um lote para outro entram em **Registrar movimento**.

Para vender gado, diga antes quantas cabeças podem ser vendidas.

## Gastos

Ao aprovar um gasto, responda **Como este gasto conta?**:

- **Custo de agora**: já foi usado, como o diesel de hoje.
- **Compra para usar depois**: vai para o estoque, como o adubo. Só vira custo quando você tocar em **Registrar uso**.
- **Investimento**: dura muito tempo, como uma máquina. Fica fora do custo.

Você pode dividir um custo entre café, gado, leite e geral, e escrever como dividiu. Também pode separar em parcelas.

Em **Gastos** ficam os custos por atividade e por categoria, o que há **A pagar**, o que já foi **Pago**, o que há **A receber** e o que foi **Recebido**. O sistema não movimenta dinheiro. Ele só guarda o que você registra em **Registrar pagamento**.

## Coletas de leite

Quando a retirada é conferida, ela aparece em **Coletas de leite**. Informe quantos litros o laticínio aceitou:

- **Resolver**: está certo, ou a diferença foi aceita. Depois disso, a coleta não muda mais.
- **Deixar em discussão**: a diferença ainda está sendo conversada.

## Preços e ofertas

![Tela Preços e ofertas, com duas referências e duas ofertas inventadas](telas/gestao-precos.png)

- **Nova referência**: um preço publicado, copiado à mão. Não tem comprador.
- **Nova oferta**: a proposta de um comprador. Use um apelido, e não o nome verdadeiro.

Preço, prazo, frete e comissão entram como o comprador informou. O que você não sabe fica como **Não informado**, e a conta mostra que falta.

O sistema não busca preço sozinho. Os links para consulta são de páginas do Espírito Santo. Um preço vencido continua na lista, mas não vale como preço de hoje.

## Simular e vender

![Simulação de venda de café, comparando a referência com duas ofertas inventadas](telas/gestao-simulacao.png)

1. No lote, toque em **Simular venda**.
2. Escolha uma referência e até duas ofertas, diga a quantidade e toque em **Calcular**. No gado, cabem três ofertas.
3. Compare o **líquido**: o que sobra depois de frete, comissão e descontos. Simular não grava nada.
4. Se quiser seguir com uma oferta, escolha vender por ela e confirme. O lote reserva a quantidade. Nada sai dele ainda.
5. Quando o produto sair, toque em **Registrar entrega**.
6. Se o comprador não levar tudo, use **Encerrar o que falta**.
7. Com a conta do comprador na mão, use **Conferir o acerto** e escreva o valor de verdade. Um acerto guardado não pode ser desfeito.
8. Quando o dinheiro entrar, registre o recebimento.

O sistema faz a conta e mostra o que falta saber. A decisão é sua. Ele não garante preço nem pagamento.

## Fechar o dia

![Tela do dia, com as atividades a conferir e o que falta para fechar](telas/gestao-dia.png)

1. Em **Hoje**, abra a situação do dia.
2. Responda se houve movimento em café, gado e leite.
3. Toque em **Marcar gastos como revisados**.
4. Resolva o que estiver em **Por resolver**.
5. Toque em **Fechar o dia**.

Se algo desse dia chegar depois, ele reabre sozinho e pede nova decisão.

## Diário

O **Diário** guarda as anotações livres de todo mundo. Busque por uma palavra inteira, com os acentos, ou por data.

Em cada anotação, a gestão pode:

- **Corrigir anotação**, com motivo. O texto de antes fica no histórico.
- **Retirar por privacidade**: esconde a anotação de todos e não pode ser desfeito. O texto sai das telas, mas continua guardado no banco de dados. Apagar o texto de vez **ainda não está disponível**.

## O que ainda não está disponível

- Criar conta nova e trocar a própria senha.
- Apagar de vez o texto de uma anotação retirada.
- Instalar em um servidor para usar no celular da equipe.
- Fazer e restaurar cópia de segurança.
- Previsão do tempo de verdade.
