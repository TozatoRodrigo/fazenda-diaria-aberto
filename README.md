**Português** · [English](README.en.md) · [Español](README.es.md)

# Fazenda Diária

O caderno do dia a dia de uma fazenda pequena. Quem trabalha anota o que aconteceu. Quem administra confere, acompanha o saldo e compara propostas antes de vender.

> [!WARNING]
> **Em construção. Use só dados inventados.**
>
> - Não use em fazenda de verdade.
> - Não exponha à internet nem à sua rede. Use só no computador onde instalou.
> - Não há limite de conexões. Buscas pesadas repetidas podem parar o sistema para os outros.
> - As senhas das contas inventadas e o segredo do código de seis dígitos ficam sem cifra no computador.
> - Trocar a própria senha, instalar em servidor e fazer ou restaurar cópia ainda não estão disponíveis.

![Tela Hoje da gestão, com previsão simulada, Anotação livre, situação do dia, café livre para venda e a última anotação, tudo com dados inventados](docs/telas/gestao-hoje.png)

## Para quem é

- **Fazendas pequenas** com café, gado de corte ou leite.
- **Pequenos empreendedores** que ajudam fazendas e querem experimentar, adaptar e melhorar o sistema para a sua região.

O código é aberto e gratuito. Os guias foram escritos para quem não programa.

## O que já funciona

- **Anotar** com as próprias palavras, ou registrar leite, café, gado, gasto e dia sem movimento.
- **Continuar sem sinal.** O que foi salvo fica guardado no aparelho e é enviado quando o sinal volta, com o sistema aberto.
- **Conferir.** A gestão aprova, devolve ou corrige com motivo. Só o que foi conferido entra nas contas.
- **Saber o que há** em cada lote: o que existe, o que já foi prometido e o que está livre.
- **Acompanhar gastos**, contas a pagar e a receber.
- **Comparar propostas** de venda, com frete, comissão e prazo, e ver quanto sobra de cada uma.
- **Registrar a venda** até a entrega, o acerto e o recebimento.
- **Fechar o dia**, com o que ficou por resolver.
- **Usar em português, inglês ou espanhol.**

## Telas

As contas, os nomes e os números são inventados.

| Anotar | Registrar o leite | Sem sinal |
| :---: | :---: | :---: |
| <img src="docs/telas/equipe-inicio.png" alt="Tela O que vai anotar?, com as atividades" width="230"> | <img src="docs/telas/equipe-leite.png" alt="Tela Quantos litros?, com a quantidade e o tanque" width="230"> | <img src="docs/telas/equipe-falta-enviar.png" alt="Meus registros, com uma anotação que falta enviar" width="230"> |

![Simulação de venda de café, comparando uma referência e duas ofertas inventadas](docs/telas/gestao-simulacao.png)

## Experimentar

Você precisa de um computador com Linux de 64 bits e de uns 20 minutos. O guia explica cada passo, o que aparece na tela, como parar e como apagar tudo:

**[Experimentar em um computador](docs/experimentar.md)**

Já tem Node.js 22.24 e pnpm 12.30.1? Então é isto:

```sh
git clone https://github.com/TozatoRodrigo/fazenda-diaria-aberto.git
cd fazenda-diaria-aberto
APP_ROLE=app pnpm subir
```

Depois abra <http://127.0.0.1:4100>. As três contas inventadas ficam em `.pg/local/contas.json`.

## Guias

- [Experimentar em um computador](docs/experimentar.md)
- [Guia da equipe](docs/guia-da-equipe.md), para quem anota
- [Guia da gestão](docs/guia-da-gestao.md), para quem confere e vende
- [Perguntas comuns](docs/perguntas-comuns.md)
- [Como contribuir](CONTRIBUTING.md), com ou sem programação
- [Avisar sobre uma falha de segurança](SECURITY.md)

## Limites de hoje

- Só foi testado em Linux de 64 bits. Windows e Mac não foram testados.
- Nenhum celular de verdade foi testado. As telas foram vistas no computador, em tamanho de celular.
- O inglês e o espanhol não foram revisados por quem fala essas línguas desde criança.
- A previsão do tempo é simulada e só para Ecoporanga, no Espírito Santo, usada como cidade de exemplo.
- O horário é sempre o de Brasília.
- Os links para consultar preços são do Espírito Santo, e o preço é copiado à mão.
- Cada instalação cuida de uma fazenda só, com as três contas de exemplo.

**Ainda não disponível:** criar conta e trocar a própria senha, apagar de vez o texto de uma anotação retirada, instalar em servidor, fazer e restaurar cópia.

## Licença

O código é aberto sob a licença [MIT](LICENSE). As fontes Noto seguem a [SIL Open Font License 1.1](web/public/fonts/OFL.txt), e a lista de palavras da BIP-39 tem [aviso próprio](web/words/ORIGEM.md). A lista completa está em [Licenças de terceiros](LICENCAS-DE-TERCEIROS.md).

A previsão do tempo desta versão é simulada, com números inventados, no formato do [MET Norway](https://api.met.no/).
