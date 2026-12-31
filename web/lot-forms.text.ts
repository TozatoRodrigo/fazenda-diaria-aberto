import type { components } from "../contrato/generated.js";
import { texts } from "./language.js";
import type { Draft } from "./lots-api.js";

type Schemas = components["schemas"];
type Unit = Schemas["StockUnit"];
type Basis = Exclude<Draft["basis"], "">;

export const words = texts(
  {
    again: "Tentar de novo",
    futureDay: "Esse dia ainda não chegou na fazenda. Confira a data e o relógio do aparelho.",
    unsure: "Ainda sem confirmação",
    count: {
      quantity: {
        kgHarvest: "Quantos kg há no lote",
        bag60kg: "Quantas sacas de 60\u00a0kg há no lote",
        head: "Quantas cabeças há no lote",
        litre: "Quantos litros há no lote",
      } satisfies Record<Unit, string>,
      quantityHint: "Se contou e não há nada, escreva 0.",
      day: "Dia da contagem",
      dayHint: "Informe quanto havia no começo desse dia, antes das ordenhas, colheitas e saídas.",
    },
    lot: {
      back: "Voltar aos lotes",
      title: "Qual lote vai abrir?",
      intro:
        "Um lote é o que você quer acompanhar separado. Comece pelo saldo inicial, sem refazer o passado.",
      activity: "O que há neste lote",
      label: "Nome do lote",
      labelHint: "A equipe vê este nome. Não escreva preço nem comprador.",
      stage: "Como o café está",
      kgHarvest: "Em processamento, em kg",
      bag60kg: "Beneficiado, em sacas de 60\u00a0kg",
      extras: "Se souber",
      extrasHint: "O lote abre mesmo sem estes dados.",
      plot: "Talhão",
      crop: "Safra",
      quality: "Qualidade",
      market: "Praça de venda",
      dairyHint: "Se souber. A simulação só usa preço da mesma praça.",
      category: "Categoria",
      categoryHint: "Por exemplo, bezerros, garrotes ou vacas.",
      beefHint:
        "Se ainda não sabe, deixe em branco. Sem a praça, nenhum preço serve para comparar.",
      eligible: "Cabeças que podem ser vendidas",
      eligibleHint: "Se ainda não sabe, deixe em branco.",
      basis: "Peso",
      noBasis: "Ainda sem peso",
      bases: {
        average: "Média por cabeça",
        sample_average: "Média de uma amostra",
        total_live: "Peso vivo do lote inteiro",
        carcass: "Carcaça do lote inteiro",
      } satisfies Record<Basis, string>,
      kgPerHead: "Kg por cabeça",
      kgInLot: "Kg no lote inteiro",
      weighedOn: "Dia da pesagem",
      when: "Saldo do lote",
      laterHint: "O lote abre com o saldo sem informar. Você informa quando contar.",
      nowHint: (unit: string) => `Este lote é contado em ${unit}.`,
      now: "Informar agora",
      later: "Informar depois",
      open: "Abrir lote",
      opening: "Abrindo o lote",
      already: "O lote já foi aberto",
      refused: "O lote não foi aberto",
      seeLots: "Ver os lotes",
      repeated: {
        coffee: (label: string) =>
          `Já existe um lote de café com o nome “${label}”. Escreva outro nome.`,
        beef: (label: string) =>
          `Já existe um lote de gado com o nome “${label}”. Escreva outro nome.`,
        milk: (label: string) =>
          `Já existe um lote de leite com o nome “${label}”. Escreva outro nome.`,
      },
      reasons: {
        NAME_TAKEN: "Já existe um lote desta atividade com esse nome. Escreva outro nome.",
        KEY_CONFLICT:
          "O primeiro envio tinha chegado, com o que estava escrito antes. Veja o lote na lista.",
        INVALID_STATE:
          "O saldo não combina com as cabeças que podem ser vendidas. Confira os dois números.",
        INCOMPATIBLE_UNIT: "A unidade do saldo não combina com este lote. Confira o que há nele.",
      },
    },
    balance: {
      back: "Voltar ao lote",
      title: "Quanto há no lote?",
      loading: "Abrindo o lote…",
      intro: "O saldo inicial não entra como produção nem como receita.",
      already: "O saldo deste lote já foi informado",
      counted: (quantity: string, day: string) => `${quantity} na contagem de ${day}.`,
      today: (quantity: string) => `Hoje há ${quantity}.`,
      see: "Ver o lote",
      save: "Informar saldo",
      saving: "Guardando o saldo",
      taken: "O saldo já foi informado",
      refused: "O saldo não foi guardado",
      reread: "Reler o lote",
      unaccepted:
        "O sistema não aceitou este saldo. Confira a quantidade e o dia. Se outra pessoa já informou, releia o lote.",
      reasons: {
        VERSION_CONFLICT:
          "Outra pessoa ou outra aba informou antes. O que você digitou continua aqui e não foi guardado.",
        KEY_CONFLICT: "Este lote já pode ter saldo. Confira o lote antes de tentar de novo.",
        INVALID_STATE:
          "Este lote já pode ter saldo, ou a quantidade não combina com ele. Confira o número e releia o lote.",
        INCOMPATIBLE_UNIT:
          "A unidade não combina com este lote. Releia o lote e confira em que ele é contado.",
      },
    },
  },
  {
    again: "Try again",
    futureDay: "That day has not started yet at the farm. Check the date and the device clock.",
    unsure: "Not confirmed yet",
    count: {
      quantity: {
        kgHarvest: "How many kg are in the lot",
        bag60kg: "How many 60\u00a0kg bags are in the lot",
        head: "How many head are in the lot",
        litre: "How many liters are in the lot",
      },
      quantityHint: "If you counted and there is nothing, enter 0.",
      day: "Count date",
      dayHint:
        "Enter how much there was at the start of that day, before the milkings, harvests and stock going out.",
    },
    lot: {
      back: "Back to the lots",
      title: "Which lot are you opening?",
      intro:
        "A lot is anything you want to track separately. Start with the opening balance, without redoing the past.",
      activity: "What is in this lot",
      label: "Lot name",
      labelHint: "The team sees this name. Do not write prices or buyers.",
      stage: "Stage of the coffee",
      kgHarvest: "In processing, in kg",
      bag60kg: "Green coffee, in 60\u00a0kg bags",
      extras: "If you know",
      extrasHint: "The lot opens even without this information.",
      plot: "Field block",
      crop: "Crop year",
      quality: "Quality",
      market: "Market location",
      dairyHint: "If you know. The simulation only uses prices from the same market location.",
      category: "Category",
      categoryHint: "For example, calves, steers or cows.",
      beefHint:
        "If you do not know yet, leave it blank. Without the market location, no price can be compared.",
      eligible: "Head that can be sold",
      eligibleHint: "If you do not know yet, leave it blank.",
      basis: "Weight",
      noBasis: "No weight yet",
      bases: {
        average: "Average per head",
        sample_average: "Average of a sample",
        total_live: "Live weight of the whole lot",
        carcass: "Carcass weight of the whole lot",
      },
      kgPerHead: "Kg per head",
      kgInLot: "Kg in the whole lot",
      weighedOn: "Weighing date",
      when: "Lot balance",
      laterHint: "The lot opens with no balance entered. You enter it when you count.",
      nowHint: (unit) => `This lot is counted in ${unit}.`,
      now: "Enter now",
      later: "Enter later",
      open: "Open lot",
      opening: "Opening the lot",
      already: "The lot was already opened",
      refused: "The lot was not opened",
      seeLots: "See the lots",
      repeated: {
        coffee: (label) => `There is already a coffee lot named “${label}”. Enter another name.`,
        beef: (label) => `There is already a cattle lot named “${label}”. Enter another name.`,
        milk: (label) => `There is already a milk lot named “${label}”. Enter another name.`,
      },
      reasons: {
        NAME_TAKEN: "There is already a lot for this activity with that name. Enter another name.",
        KEY_CONFLICT:
          "The first submission had arrived, with what was written before. See the lot in the list.",
        INVALID_STATE:
          "The balance does not match the head that can be sold. Check the two numbers.",
        INCOMPATIBLE_UNIT: "The balance unit does not match this lot. Check what is in it.",
      },
    },
    balance: {
      back: "Back to the lot",
      title: "How much is in the lot?",
      loading: "Opening the lot…",
      intro: "The opening balance does not count as production or income.",
      already: "This lot's balance was already entered",
      counted: (quantity, day) => `${quantity} in the count on ${day}.`,
      today: (quantity) => `Today there is ${quantity}.`,
      see: "See the lot",
      save: "Enter balance",
      saving: "Saving the balance",
      taken: "The balance was already entered",
      refused: "The balance was not saved",
      reread: "Reload the lot",
      unaccepted:
        "The system did not accept this balance. Check the quantity and the date. If someone else already entered it, reload the lot.",
      reasons: {
        VERSION_CONFLICT:
          "Another person or another tab entered it first. What you typed is still here and was not saved.",
        KEY_CONFLICT: "This lot may already have a balance. Check the lot before trying again.",
        INVALID_STATE:
          "This lot may already have a balance, or the quantity does not match it. Check the number and reload the lot.",
        INCOMPATIBLE_UNIT:
          "The unit does not match this lot. Reload the lot and check what it is counted in.",
      },
    },
  },
  {
    again: "Intentar de nuevo",
    futureDay: "Ese día aún no llegó a la finca. Revise la fecha y el reloj del dispositivo.",
    unsure: "Aún sin confirmación",
    count: {
      quantity: {
        kgHarvest: "Cuántos kg hay en el lote",
        bag60kg: "Cuántos sacos de 60\u00a0kg hay en el lote",
        head: "Cuántas cabezas hay en el lote",
        litre: "Cuántos litros hay en el lote",
      },
      quantityHint: "Si contó y no hay nada, escriba 0.",
      day: "Fecha del conteo",
      dayHint:
        "Ingrese cuánto había al comienzo de ese día, antes de los ordeños, las cosechas y las salidas.",
    },
    lot: {
      back: "Volver a los lotes",
      title: "¿Qué lote va a abrir?",
      intro:
        "Un lote es lo que usted quiere seguir por separado. Comience por el saldo inicial, sin rehacer el pasado.",
      activity: "Qué hay en este lote",
      label: "Nombre del lote",
      labelHint: "El equipo ve este nombre. No escriba precio ni comprador.",
      stage: "Cómo está el café",
      kgHarvest: "En proceso, en kg",
      bag60kg: "Café verde, en sacos de 60\u00a0kg",
      extras: "Si lo sabe",
      extrasHint: "El lote se abre aunque falten estos datos.",
      plot: "Parcela",
      crop: "Año de cosecha",
      quality: "Calidad",
      market: "Plaza",
      dairyHint: "Si la sabe. La simulación solo usa precios de la misma plaza.",
      category: "Categoría",
      categoryHint: "Por ejemplo, terneros, novillos o vacas.",
      beefHint:
        "Si aún no la sabe, déjela en blanco. Sin la plaza, ningún precio sirve para comparar.",
      eligible: "Cabezas que se pueden vender",
      eligibleHint: "Si aún no lo sabe, déjelo en blanco.",
      basis: "Peso",
      noBasis: "Aún sin peso",
      bases: {
        average: "Promedio por cabeza",
        sample_average: "Promedio de una muestra",
        total_live: "Peso vivo de todo el lote",
        carcass: "Canal de todo el lote",
      },
      kgPerHead: "Kg por cabeza",
      kgInLot: "Kg en todo el lote",
      weighedOn: "Fecha del pesaje",
      when: "Saldo del lote",
      laterHint: "El lote se abre sin saldo ingresado. Usted lo ingresa cuando cuente.",
      nowHint: (unit) => `Este lote se cuenta en ${unit}.`,
      now: "Ingresar ahora",
      later: "Ingresar después",
      open: "Abrir lote",
      opening: "Abriendo el lote",
      already: "El lote ya se abrió",
      refused: "El lote no se abrió",
      seeLots: "Ver los lotes",
      repeated: {
        coffee: (label) =>
          `Ya existe un lote de café con el nombre “${label}”. Escriba otro nombre.`,
        beef: (label) =>
          `Ya existe un lote de ganado con el nombre “${label}”. Escriba otro nombre.`,
        milk: (label) =>
          `Ya existe un lote de leche con el nombre “${label}”. Escriba otro nombre.`,
      },
      reasons: {
        NAME_TAKEN: "Ya existe un lote de esta actividad con ese nombre. Escriba otro nombre.",
        KEY_CONFLICT:
          "El primer envío había llegado, con lo que estaba escrito antes. Vea el lote en la lista.",
        INVALID_STATE:
          "El saldo no coincide con las cabezas que se pueden vender. Revise los dos números.",
        INCOMPATIBLE_UNIT: "La unidad del saldo no corresponde a este lote. Revise qué hay en él.",
      },
    },
    balance: {
      back: "Volver al lote",
      title: "¿Cuánto hay en el lote?",
      loading: "Abriendo el lote…",
      intro: "El saldo inicial no entra como producción ni como ingreso.",
      already: "El saldo de este lote ya se ingresó",
      counted: (quantity, day) => `${quantity} en el conteo del ${day}.`,
      today: (quantity) => `Hoy hay ${quantity}.`,
      see: "Ver el lote",
      save: "Ingresar saldo",
      saving: "Guardando el saldo",
      taken: "El saldo ya se ingresó",
      refused: "El saldo no se guardó",
      reread: "Volver a leer el lote",
      unaccepted:
        "El sistema no aceptó este saldo. Revise la cantidad y la fecha. Si otra persona ya lo ingresó, vuelva a leer el lote.",
      reasons: {
        VERSION_CONFLICT:
          "Otra persona u otra pestaña lo ingresó antes. Lo que usted escribió sigue aquí y no se guardó.",
        KEY_CONFLICT: "Este lote ya puede tener saldo. Revise el lote antes de intentar de nuevo.",
        INVALID_STATE:
          "Este lote ya puede tener saldo, o la cantidad no coincide con él. Revise el número y vuelva a leer el lote.",
        INCOMPATIBLE_UNIT:
          "La unidad no corresponde a este lote. Vuelva a leer el lote y revise en qué se cuenta.",
      },
    },
  },
);
