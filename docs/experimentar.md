# Experimentar em um computador

Este guia começa do zero. Você não precisa saber programar: é copiar um comando de cada vez, colar no terminal e conferir o que aparece.

> [!WARNING]
> Use só dados inventados. O sistema está em construção e ainda não serve para uma fazenda de verdade. Não abra o acesso para a internet nem para outros aparelhos da sua rede.

**Tempo:** cerca de 20 minutos, conforme a internet e o computador.
**Custo:** nenhum.
**No fim:** você pode [apagar tudo](#11-apagar-tudo).

## Antes de começar

Você precisa de:

- um computador com **Linux de 64 bits**. O guia foi seguido em um Linux baseado no Ubuntu 24.04. Em Windows e Mac, ainda não foi testado;
- internet para instalar. Depois, o sistema liga e funciona sem ela;
- cerca de 1 GB livre no disco;
- Chromium ou Google Chrome. O sistema só foi testado no Chromium.

Use o seu usuário de todo dia. Não use `sudo` nem o usuário administrador: o banco de dados não abre assim.

## 1. Abrir o terminal

O terminal é a janela onde se digitam comandos. Na maioria dos Linux, aperte **Ctrl + Alt + T**, ou procure por "Terminal" no menu.

Para colar no terminal, use **Ctrl + Shift + V**. Depois aperte **Enter**.

Confira se o computador serve:

```sh
uname -sm
```

Tem de aparecer:

```text
Linux x86_64
```

E confira o idioma básico do sistema:

```sh
locale -a | grep -i 'c.utf'
```

Tem de aparecer `C.utf8`. Se não aparecer nada, pare aqui: o banco de dados não vai abrir neste computador.

## 2. Instalar o Node.js

O Node.js é o programa que faz o sistema funcionar. O nvm instala a versão certa só para o seu usuário, sem mexer no resto do computador.

```sh
wget -qO- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
```

No caminho podem aparecer linhas em inglês que começam com `hint:`. Se já houver Node.js no computador, pode aparecer também um aviso longo, que começa com `You currently have modules installed globally`. Nenhum dos dois é erro: pode seguir.

No fim aparece um aviso para fechar e abrir o terminal de novo:

```text
=> Close and reopen your terminal to start using nvm or run the following to use it now:
```

**Feche o terminal e abra outro.** Depois:

```sh
nvm install 22.24.0
```

Termina assim:

```text
Now using node v22.24.0 (npm v10.9.9)
Creating default alias: default -> 22.24.0 (-> v22.24.0 *)
```

## 3. Instalar o pnpm

O pnpm baixa as peças que o sistema usa.

```sh
npm install --global pnpm@12.30.1
```

Aparece `added 2 packages`. Confira a versão:

```sh
pnpm --version
```

Tem de aparecer `12.30.1`.

## 4. Baixar o projeto

1. Abra <https://github.com/TozatoRodrigo/fazenda-diaria-aberto>.
2. Toque no botão verde **Code** e em **Download ZIP**.
3. O arquivo `fazenda-diaria-aberto-main.zip` vai para a pasta de downloads.

No terminal, entre na pasta de downloads, abra o arquivo e entre na pasta do projeto:

```sh
cd ~/Downloads
unzip -q fazenda-diaria-aberto-main.zip
cd fazenda-diaria-aberto-main
```

Se a sua pasta de downloads tiver outro nome, troque `Downloads` por ele.

Quem já usa git pode clonar. A pasta vai se chamar `fazenda-diaria-aberto`:

```sh
git clone https://github.com/TozatoRodrigo/fazenda-diaria-aberto.git
cd fazenda-diaria-aberto
```

## 5. Ligar o sistema

Dentro da pasta do projeto:

```sh
APP_ROLE=app pnpm subir
```

O `APP_ROLE=app` é obrigatório, porque a pasta não se chama `app`. Sem ele, o sistema não liga.

Na primeira vez, o comando baixa as peças, monta o sistema e cria o banco de dados. No nosso teste, levou um minuto e meio. Está pronto quando aparece esta linha:

```text
HTTP http://127.0.0.1:4100 | PostgreSQL 127.0.0.1:4101
```

Antes dela passam avisos em inglês, como `Some chunks are larger than 500 kB` e uma linha que começa com `strict mode: missing type`. Pode seguir. Durante o uso, aparecem linhas com `requestId`: também é normal.

**Deixe esta janela aberta.** Enquanto ela estiver aberta, o sistema está ligado.

## 6. Ver as senhas inventadas

O sistema cria três contas de exemplo no seu computador, com senhas sorteadas. Abra um **segundo terminal** e entre na mesma pasta:

```sh
cd ~/Downloads/fazenda-diaria-aberto-main
cat .pg/local/contas.json
```

Aparecem as três contas. O campo `password` é a senha:

| Conta | Quem é |
| --- | --- |
| `lia` | Alguém da equipe |
| `beto` | Outra pessoa da equipe |
| `gestao` | Quem administra a fazenda |

As senhas ficam nesse arquivo sem proteção, e por isso não servem para dado de verdade. Não mostre o arquivo a ninguém nem coloque em foto.

## 7. Entrar como equipe

1. No navegador, abra <http://127.0.0.1:4100>. Esse endereço só funciona neste computador.
2. Em **Identificação**, escreva `lia`. Em **Senha**, cole a senha dela, sem as aspas.
3. Deixe **Código da gestão** em branco e toque em **Entrar**.
4. O sistema pede a frase do aparelho, que abre as anotações sem sinal. Toque em **Usar esta**, **anote a frase** e toque em **Guardar e continuar**. Ela é pedida em **Abrir sem sinal**, a tela que aparece quando o sistema está parado. Com ele ligado, você entra com a senha.

Aparece a tela **O que vai anotar?**. Para ver como fica no celular, deixe a janela do navegador bem estreita.

Agora anote duas coisas inventadas:

1. Toque em **Anotação livre**, escreva `Cerca do pasto arrumada.` e toque em **Salvar**. Aparece **Anotação salva**.
2. Volte em **Anotar** e toque em **Gasto**. Em **O que foi?**, escreva `Óleo do trator`. Em **Valor em reais, se souber**, escreva `120`. Em **Para qual atividade?**, escolha **Geral** e toque em **Salvar no computador**. Aparece **Recebido**, com **Aguardando conferência**. Em um celular, esse botão se chama **Salvar no celular**. Em um tablet, **Salvar no tablet**.

Para sair, toque no nome **Lia**, no alto da tela, e em **Sair**.

## 8. Entrar como gestão

A gestão entra com a senha e mais um código de seis dígitos, que muda a cada 30 segundos. Para ver o código de agora, cole isto no segundo terminal, em uma linha só:

```sh
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { TOTP } from "otpauth"; const { accounts } = JSON.parse(readFileSync(".pg/local/contas.json", "utf8")); console.log(new TOTP({ secret: accounts.find((a) => a.totpSecret).totpSecret }).generate());'
```

Aparecem seis números. Entre com `gestao`, a senha dela e esses números em **Código da gestão**. Cada código vale uma vez. Se o sistema recusar, espere meio minuto e rode o comando de novo.

Se preferir, cadastre o `totpSecret` da conta `gestao` em um aplicativo de códigos no celular, pela opção de digitar a chave. Esse caminho ainda não foi testado com um celular de verdade.

Crie a frase do aparelho como antes. Aparece a tela **Hoje**.

## 9. Fazer o caminho completo

1. Em **Hoje**, role até **Pendências** e toque ali. O gasto da Lia está lá.
2. Abra o gasto e toque em **Aprovar**.
3. Em **Como este gasto conta?**, escolha **Custo de agora**. A atividade **Geral** já vem marcada. Em **Quando vence?**, escolha uma data.
4. Toque em **Aprovar com estes dados**. Aparece **Registro conferido**.
5. Toque em **Ver em Gastos**. Os R$ 120 já estão na conta.

Esse é o centro do sistema: a equipe anota, a gestão confere, e só então o número conta.

Para continuar, veja o [guia da equipe](guia-da-equipe.md) e o [guia da gestão](guia-da-gestao.md).

## 10. Parar e ligar de novo

Para parar, vá à primeira janela do terminal e aperte **Ctrl + C**. Podem aparecer `[ELIFECYCLE] Command failed with exit code 130.` e `Conexão ociosa interrompida.` Não é erro: é só a parada. Espere o terminal voltar a aceitar comandos antes de fechar a janela.

Para ligar outro dia, abra o terminal e rode:

```sh
cd ~/Downloads/fazenda-diaria-aberto-main
APP_ROLE=app pnpm subir
```

O que você anotou continua lá, com as mesmas senhas.

## 11. Apagar tudo

Pare o sistema com **Ctrl + C**. Depois apague a pasta do projeto. As contas, as senhas e o banco de dados ficam dentro dela e vão junto:

```sh
cd ~
rm -rf ~/Downloads/fazenda-diaria-aberto-main ~/Downloads/fazenda-diaria-aberto-main.zip
```

Confira o nome antes de apertar Enter: esse comando não pede confirmação e não tem volta.

O navegador também guarda uma parte, para anotar sem sinal. Nas configurações dele, procure os dados de sites e apague os de `127.0.0.1`.

### Apagar também o Node.js e o pnpm

> [!WARNING]
> Só faça isto se o nvm, o Node.js e o pnpm entraram neste computador por causa deste guia. **Se você já usava algum deles, pare aqui.** Os comandos apagam todas as versões do Node.js que o nvm instalou, os programas instalados com elas e as peças que o pnpm e o npm guardam para os seus outros projetos.

```sh
rm -rf "$(pnpm store path)"
rm -rf ~/.nvm ~/.npm ~/.cache/pnpm ~/.local/share/pnpm ~/.local/state/pnpm
sed -i.antes '/NVM_DIR/d' ~/.bashrc
```

O último comando tira do `.bashrc`, o arquivo de preparo do terminal, as três linhas que o nvm colocou. O arquivo de antes fica guardado como `.bashrc.antes`. Feche o terminal.

## Se algo der errado

| O que aparece | O que fazer |
| --- | --- |
| `nvm: command not found` ou `pnpm: command not found` | Feche o terminal, abra outro e tente de novo. |
| `Falha na inicialização. Confira a cópia, as portas e o banco local.` | Confira se o comando começa com `APP_ROLE=app`. Veja se o sistema já não está ligado em outra janela. Confira se você não está como administrador. |
| Sem internet, o comando para no começo e não anda | Aperte **Ctrl + C**, ligue a internet e rode de novo. Isso só acontece se uma limpeza do computador apagou os arquivos temporários do pnpm. |
| O navegador diz que não conseguiu abrir a página | Veja se a janela do passo 5 continua aberta e se a linha com o endereço apareceu. |
| **Não foi possível entrar. Confira a identificação, a senha e, se for da gestão, o código.** | Copie a senha de novo, sem as aspas. Na gestão, gere outro código. |
| **Muitas tentativas. Espere 15 minutos e tente de novo.** | A conta espera depois de cinco entradas recusadas. |
| **A tela ficou parada e foi fechada para proteger as anotações. Entre de novo.** | É de propósito, depois de 15 minutos sem uso. Entre de novo. |

Não resolveu? Veja as [perguntas comuns](perguntas-comuns.md) ou [abra um pedido no GitHub](https://github.com/TozatoRodrigo/fazenda-diaria-aberto/issues), sem senhas nem dados de verdade.
