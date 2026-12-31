[Português](README.md) · [English](README.en.md) · **Español**

# Fazenda Diária

El cuaderno diario de una finca pequeña. Quien trabaja anota lo que pasó. Quien administra lo revisa, sigue el saldo y compara ofertas antes de vender.

> [!WARNING]
> **En construcción. Use solo datos inventados.**
>
> - No lo use en una finca real.
> - No lo exponga a internet ni a su red. Úselo solo en la computadora donde lo instaló.
> - No hay límite de conexiones. Las búsquedas pesadas repetidas pueden detener el sistema para los demás.
> - Las contraseñas de las cuentas inventadas y el secreto del código de seis dígitos se guardan sin cifrar en la computadora.
> - Cambiar la propia contraseña, instalar en un servidor y hacer o restaurar una copia de seguridad todavía no están disponibles.

![Pantalla Hoy de la administración, con pronóstico simulado, nota libre, situación del día, café libre para la venta y la última nota, todo con datos inventados](docs/telas/gestao-hoje-es.png)

## Para quién es

Fincas pequeñas con café, ganado de carne o leche, y pequeños emprendedores que ayudan a esas fincas y quieren probarlo, adaptarlo y mejorarlo para su región. El código es abierto y gratuito.

## Lo que ya funciona

- Anotar con sus propias palabras, o registrar leche, café, ganado, gastos y días sin movimiento.
- Seguir anotando sin señal y enviar después.
- Revisar: la administración aprueba, devuelve o corrige cada registro, y solo cuenta lo revisado.
- Seguir el saldo de cada lote, los gastos y las cuentas por pagar y por cobrar.
- Comparar ofertas, con flete, comisión y plazos, y registrar la venta hasta el cobro.
- Cerrar el día.
- Pantallas en portugués, inglés y español.

<img src="docs/telas/equipe-inicio-es.png" alt="Pantalla inicial del equipo en español, en tamaño de celular" width="260">

## Probarlo

Necesita una computadora con Linux de 64 bits, Node.js 22.24 y pnpm 12.30.1:

```sh
git clone https://github.com/TozatoRodrigo/fazenda-diaria-aberto.git
cd fazenda-diaria-aberto
APP_ROLE=app pnpm subir
```

Después abra <http://127.0.0.1:4100>. Las tres cuentas inventadas están en `.pg/local/contas.json`. Elija **Español** en la parte de arriba de la pantalla de entrada. Presione Ctrl + C para detenerlo.

La [guía paso a paso](docs/experimentar.md) empieza desde cero y muestra cómo borrar todo. Por ahora está solo en portugués, igual que la [guía del equipo](docs/guia-da-equipe.md), la [guía de la administración](docs/guia-da-gestao.md), las [preguntas comunes](docs/perguntas-comuns.md) y [cómo contribuir](CONTRIBUTING.md).

## Límites de hoy

- Solo se probó en Linux de 64 bits. Windows y Mac no se probaron.
- No se probó ningún celular real.
- Ningún hablante nativo revisó el inglés ni el español.
- El pronóstico del tiempo es simulado, para una sola ciudad de ejemplo: Ecoporanga, en Espírito Santo, Brasil.
- La hora es siempre la de Brasilia.
- Los enlaces para consultar precios son de Espírito Santo, y el precio se copia a mano.

**Todavía no disponible:** crear cuentas y cambiar la propia contraseña, borrar definitivamente el texto de una nota retirada, instalar en un servidor, hacer y restaurar una copia de seguridad.

¿Encontró una falla de seguridad? No abra una issue pública con los detalles. Siga el [aviso de seguridad](SECURITY.md) (en portugués).

## Licencia

El código es abierto bajo la licencia [MIT](LICENSE). Las fuentes y las listas de palabras tienen avisos propios, reunidos en [licencias de terceros](LICENCAS-DE-TERCEIROS.md) (en portugués).
