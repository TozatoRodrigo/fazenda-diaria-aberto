# Perguntas comuns

## Sobre o projeto

**Posso usar na minha fazenda hoje?**
Ainda não. O sistema está em construção. Use só dados inventados, para conhecer e dar opinião.

**Quanto custa?**
Nada. O código é aberto, com a licença [MIT](../LICENSE): qualquer pessoa pode usar, mudar e até oferecer como serviço, desde que mantenha o aviso da licença. Não há garantia.

**Para que tipo de fazenda ele foi pensado?**
Fazendas pequenas com café, gado de corte ou leite. Cada instalação cuida de uma fazenda só.

**Sou um pequeno empreendedor e ajudo fazendas. O que faço primeiro?**
[Experimente em um computador](experimentar.md), faça o caminho completo com dados inventados e conte o que faltou para a sua região. Veja [como contribuir](../CONTRIBUTING.md).

**Funciona em inglês e espanhol?**
Sim. As telas têm português, inglês e espanhol. O inglês e o espanhol ainda não foram revisados por quem fala essas línguas desde criança. Os guias estão em português.

## Sobre a instalação

**Funciona no Windows ou no Mac?**
Não sabemos. Só foi testado em Linux de 64 bits.

**Consigo abrir no meu celular?**
Ainda não. Esta versão só abre no computador onde está instalada. O desenho para celular existe, e dá para ver estreitando a janela do navegador, mas nenhum celular de verdade foi testado.

**Posso liberar na internet ou na rede de casa para a equipe usar?**
Não. Esta versão não tem limite de conexões, e muitas buscas pesadas seguidas podem parar o sistema para todo mundo. A instalação em servidor ainda não está disponível.

**Preciso de internet para usar?**
Só para instalar. Depois, ele liga e funciona dentro do seu computador, sem internet. Se uma limpeza do computador apagar os arquivos temporários do pnpm, ligue uma vez com internet.

**Onde ficam os dados?**
Na pasta `.pg`, dentro da pasta do projeto, e uma parte no navegador, para anotar sem sinal. O sistema não envia nada para fora do computador. Veja [como apagar tudo](experimentar.md#11-apagar-tudo).

**Tem cópia de segurança?**
Ainda não. Fazer e restaurar cópia ainda não está disponível.

## Sobre contas e senhas

**Como crio uma conta nova ou troco a senha?**
Ainda não dá. Esta versão vem com três contas de exemplo: `lia`, `beto` e `gestao`.

**Onde estão as senhas?**
No arquivo `.pg/local/contas.json`, no seu computador, sem proteção. A chave do código de seis dígitos também fica sem proteção no banco de dados. É mais um motivo para não usar dado de verdade.

**Por que a tela fechou sozinha?**
Para proteger as anotações, ela fecha depois de 15 minutos sem uso. Entre de novo.

**Esqueci a frase do aparelho. E agora?**
Entre com a sua senha e toque em **Trocar a frase do aparelho**, em **Conta**.

## Sobre o que ele mostra

**A previsão do tempo é de verdade?**
Não. Os números são inventados e a cidade é sempre Ecoporanga, no Espírito Santo, usada como exemplo.

**Ele busca o preço do café ou do boi?**
Não. Você copia o preço à mão. Os links de consulta são de páginas do Espírito Santo.

**Qual horário ele usa?**
Sempre o de Brasília, mesmo que o computador esteja em outro fuso.

**Ele paga contas ou recebe dinheiro?**
Não. Ele só guarda o que você registra.

**Quem lê o que eu escrevo?**
Na equipe, cada pessoa lê só as próprias anotações. A gestão lê todas. Quem tem acesso ao computador também consegue ler o banco de dados.

**Achei uma falha de segurança. Onde aviso?**
Siga o [aviso de segurança](../SECURITY.md) e não conte os detalhes em público.
