[Português](README.md) · **English** · [Español](README.es.md)

# Fazenda Diária

The daily notebook of a small farm. The people who work write down what happened. The people who manage review it, follow the balance and compare offers before selling.

> [!WARNING]
> **Under construction. Use made-up data only.**
>
> - Do not use it on a real farm.
> - Do not expose it to the internet or to your network. Use it only on the computer where you installed it.
> - There is no connection limit. Repeated heavy searches can stop the system for everyone else.
> - The passwords of the made-up accounts and the secret behind the six-digit code are stored unencrypted on the computer.
> - Changing your own password, installing on a server, and making or restoring a backup are not available yet.

![Management's Today screen, with a simulated forecast, free note, the day's status, coffee free to sell and the latest note, all with made-up data](docs/telas/gestao-hoje-en.png)

## Who it is for

Small farms with coffee, beef cattle or milk, and small businesses that help those farms and want to try it, adapt it and improve it for their region. The code is open and free of charge.

## What works today

- Write notes in your own words, or record milk, coffee, cattle, expenses and days with no activity.
- Keep working with no signal and send later.
- Review: management approves, returns or corrects each record, and only reviewed records count.
- Follow the balance of each lot, expenses, and bills to pay and to receive.
- Compare offers, with freight, commission and payment dates, and record the sale until payment.
- Close the day.
- Screens in Portuguese, English and Spanish.

<img src="docs/telas/equipe-inicio-en.png" alt="The team's start screen in English, phone size" width="260">

## Try it

You need a 64-bit Linux computer, Node.js 22.24 and pnpm 12.30.1:

```sh
git clone https://github.com/TozatoRodrigo/fazenda-diaria-aberto.git
cd fazenda-diaria-aberto
APP_ROLE=app pnpm subir
```

Then open <http://127.0.0.1:4100>. The three made-up accounts are in `.pg/local/contas.json`. Choose **English** at the top of the sign-in screen. Press Ctrl + C to stop.

The [step-by-step guide](docs/experimentar.md) starts from zero and shows how to erase everything. For now, it is in Portuguese only, like the [team guide](docs/guia-da-equipe.md), the [management guide](docs/guia-da-gestao.md), the [common questions](docs/perguntas-comuns.md) and [how to contribute](CONTRIBUTING.md).

## Limits today

- Tested on 64-bit Linux only. Windows and Mac have not been tested.
- No real phone has been tested.
- No native speaker has reviewed the English or the Spanish.
- The weather forecast is simulated, for one example city: Ecoporanga, in Espírito Santo, Brazil.
- The time is always Brasília time.
- The links to reference prices are for Espírito Santo, and prices are copied by hand.

**Not available yet:** creating accounts and changing your own password, permanently erasing the text of a removed note, installing on a server, making and restoring a backup.

Found a security flaw? Do not open a public issue with the details. Follow the [security notice](SECURITY.md) (in Portuguese).

## License

The code is open under the [MIT](LICENSE) license. The fonts and the word lists have their own notices, listed in [third-party licenses](LICENCAS-DE-TERCEIROS.md) (in Portuguese).
