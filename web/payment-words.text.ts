import { texts } from "./language.js";
import type { Told } from "./payment-words.js";

export const words = texts(
  {
    paying: {
      title: "Registrar pagamento",
      loading: "Buscando quanto falta pagar…",
      gone: "Ela não existe ou saiu do gasto em uma correção.",
      unread: "Não foi possível ver quanto falta pagar",
      whole: [
        "Esta parcela já está paga",
        "Os pagamentos dela estão em Gastos, nos dias em que foram feitos.",
      ],
      saved: [
        "Pagamento guardado",
        (paid: string, day: string) =>
          `${paid} desta parcela contam como pagos em ${day}. O custo do gasto não mudou.`,
      ],
      since: "Dia do gasto",
      left: "Hoje falta pagar",
      leftNow: (left: string) => `Hoje falta pagar ${left}.`,
      about: "É o que falta agora. Não depende do período que você busca em Gastos.",
      form: [
        "O que foi pago",
        "Anote um pagamento que já foi feito. O aplicativo não paga a conta nem muda o custo.",
      ],
      amount: "Valor pago",
      amountField: "Valor pago, em reais",
      day: "Dia do pagamento",
      check: "Conferir pagamento",
      final: "Um pagamento guardado não pode ser desfeito.",
      confirm: "Confirmar pagamento",
      doing: "Guardando o pagamento…",
      noAmount: "Escreva o valor pago.",
      noDay: "Escolha o dia do pagamento.",
      over: (left: string) => `Passa do que falta pagar, que hoje é ${left}. Nada foi gravado.`,
      refused: "O pagamento não foi guardado",
      titles: {
        NO_ANSWER: "Ainda sem confirmação",
        KEY_CONFLICT: "O primeiro pagamento já foi guardado",
        VERSION_CONFLICT: "Esta parcela mudou",
      } satisfies Told,
      texts: {
        KEY_CONFLICT:
          "O primeiro envio tinha chegado, com o que estava escrito antes. Confira em Gastos antes de registrar outro pagamento.",
        VERSION_CONFLICT:
          "Outra pessoa ou outra aba mexeu nela antes. Nada foi gravado. Releia para ver quanto falta pagar. O que você escreveu continua aqui.",
        NOT_FOUND: "Ela saiu do gasto em uma correção. Nada foi gravado.",
        INVALID_STATE:
          "O valor passa do que falta pagar nesta parcela. Nada foi gravado. Confira o valor.",
      } satisfies Told,
    },
    receiving: {
      title: "Registrar recebimento",
      loading: "Buscando quanto falta receber…",
      gone: "Ela não existe ou não é do acerto desta venda.",
      unread: "Não foi possível ver quanto falta receber",
      whole: [
        "Esta parcela já foi recebida",
        "Os recebimentos dela estão em Gastos, nos dias em que o dinheiro entrou.",
      ],
      saved: [
        "Recebimento guardado",
        (received: string, day: string) =>
          `${received} desta parcela contam como recebidos em ${day}. O valor do acerto não mudou.`,
      ],
      since: "Dia do acerto",
      left: "Hoje falta receber",
      leftNow: (left: string) => `Hoje falta receber ${left}.`,
      about: "É o que falta agora, com tudo o que já entrou desta parcela.",
      form: [
        "O que foi recebido",
        "Registre só o valor que já entrou. O aplicativo não cobra o comprador nem muda o acerto.",
      ],
      amount: "Valor recebido",
      amountField: "Valor recebido, em reais",
      day: "Dia do recebimento",
      check: "Conferir recebimento",
      final: "Um recebimento guardado não pode ser desfeito.",
      confirm: "Confirmar recebimento",
      doing: "Guardando o recebimento…",
      noAmount: "Escreva o valor recebido.",
      noDay: "Escolha o dia do recebimento.",
      over: (left: string) => `Passa do que falta receber, que hoje é ${left}. Nada foi gravado.`,
      refused: "O recebimento não foi guardado",
      titles: {
        NO_ANSWER: "Ainda sem confirmação",
        KEY_CONFLICT: "O primeiro recebimento já foi guardado",
        VERSION_CONFLICT: "Esta parcela mudou",
      } satisfies Told,
      texts: {
        KEY_CONFLICT:
          "O primeiro envio tinha chegado, com o que estava escrito antes. Confira na venda antes de registrar outro recebimento.",
        VERSION_CONFLICT:
          "Outra pessoa ou outra aba registrou algo nela antes. Nada foi gravado. Releia para ver quanto falta receber. O que você escreveu continua aqui.",
        NOT_FOUND: "Ela não está mais nas contas. Nada foi gravado.",
        INVALID_STATE:
          "O valor passa do que falta receber nesta parcela. Nada foi gravado. Confira o valor.",
      } satisfies Told,
    },
  },
  {
    paying: {
      title: "Record payment",
      loading: "Loading what is left to pay…",
      gone: "It does not exist or was removed from the expense in a correction.",
      unread: "Could not see what is left to pay",
      whole: [
        "This installment is already paid",
        "Its payments are in Expenses, on the days they were made.",
      ],
      saved: [
        "Payment saved",
        (paid, day) =>
          `${paid} of this installment counts as paid on ${day}. The cost of the expense did not change.`,
      ],
      since: "Expense date",
      left: "Left to pay today",
      leftNow: (left) => `Left to pay today: ${left}.`,
      about: "This is what is left now. It does not depend on the period you search in Expenses.",
      form: [
        "What was paid",
        "Record a payment that was already made. The app does not pay the bill or change the cost.",
      ],
      amount: "Amount paid",
      amountField: "Amount paid, in reais",
      day: "Payment date",
      check: "Check payment",
      final: "A saved payment cannot be undone.",
      confirm: "Confirm payment",
      doing: "Saving the payment…",
      noAmount: "Enter the amount paid.",
      noDay: "Choose the payment date.",
      over: (left) =>
        `This is more than what is left to pay, which today is ${left}. Nothing was saved.`,
      refused: "The payment was not saved",
      titles: {
        NO_ANSWER: "Not confirmed yet",
        KEY_CONFLICT: "The first payment was already saved",
        VERSION_CONFLICT: "This installment changed",
      },
      texts: {
        KEY_CONFLICT:
          "The first submission had already arrived, with what was typed before. Check Expenses before recording another payment.",
        VERSION_CONFLICT:
          "Another person or another tab changed it first. Nothing was saved. Reload to see what is left to pay. What you typed is still here.",
        NOT_FOUND: "It was removed from the expense in a correction. Nothing was saved.",
        INVALID_STATE:
          "The amount is more than what is left to pay on this installment. Nothing was saved. Check the amount.",
      },
    },
    receiving: {
      title: "Record payment received",
      loading: "Loading what is left to receive…",
      gone: "It does not exist or is not part of this sale's settlement.",
      unread: "Could not see what is left to receive",
      whole: [
        "This installment was already received",
        "Its payments are in Expenses, on the days the money came in.",
      ],
      saved: [
        "Payment received saved",
        (received, day) =>
          `${received} of this installment counts as received on ${day}. The settlement amount did not change.`,
      ],
      since: "Settlement date",
      left: "Left to receive today",
      leftNow: (left) => `Left to receive today: ${left}.`,
      about: "This is what is left now, counting everything already received on this installment.",
      form: [
        "What was received",
        "Record only the amount that already came in. The app does not charge the buyer or change the settlement.",
      ],
      amount: "Amount received",
      amountField: "Amount received, in reais",
      day: "Date received",
      check: "Check payment received",
      final: "A saved payment received cannot be undone.",
      confirm: "Confirm payment received",
      doing: "Saving the payment received…",
      noAmount: "Enter the amount received.",
      noDay: "Choose the date received.",
      over: (left) =>
        `This is more than what is left to receive, which today is ${left}. Nothing was saved.`,
      refused: "The payment received was not saved",
      titles: {
        NO_ANSWER: "Not confirmed yet",
        KEY_CONFLICT: "The first payment received was already saved",
        VERSION_CONFLICT: "This installment changed",
      },
      texts: {
        KEY_CONFLICT:
          "The first submission had already arrived, with what was typed before. Check the sale before recording another payment received.",
        VERSION_CONFLICT:
          "Another person or another tab recorded something on it first. Nothing was saved. Reload to see what is left to receive. What you typed is still here.",
        NOT_FOUND: "It is no longer in the accounts. Nothing was saved.",
        INVALID_STATE:
          "The amount is more than what is left to receive on this installment. Nothing was saved. Check the amount.",
      },
    },
  },
  {
    paying: {
      title: "Registrar pago",
      loading: "Buscando cuánto falta pagar…",
      gone: "No existe o salió del gasto en una corrección.",
      unread: "No se pudo ver cuánto falta pagar",
      whole: [
        "Esta cuota ya está pagada",
        "Sus pagos están en Gastos, en los días en que se hicieron.",
      ],
      saved: [
        "Pago guardado",
        (paid, day) =>
          `${paid} de esta cuota cuentan como pagados el ${day}. El costo del gasto no cambió.`,
      ],
      since: "Fecha del gasto",
      left: "Hoy falta pagar",
      leftNow: (left) => `Hoy falta pagar ${left}.`,
      about: "Es lo que falta ahora. No depende del período que usted busca en Gastos.",
      form: [
        "Lo que se pagó",
        "Anote un pago que ya se hizo. La aplicación no paga la cuenta ni cambia el costo.",
      ],
      amount: "Valor pagado",
      amountField: "Valor pagado, en reales",
      day: "Fecha del pago",
      check: "Revisar pago",
      final: "Un pago guardado no se puede deshacer.",
      confirm: "Confirmar pago",
      doing: "Guardando el pago…",
      noAmount: "Escriba el valor pagado.",
      noDay: "Elija la fecha del pago.",
      over: (left) => `Pasa de lo que falta pagar, que hoy es ${left}. No se guardó nada.`,
      refused: "El pago no se guardó",
      titles: {
        NO_ANSWER: "Aún sin confirmación",
        KEY_CONFLICT: "El primer pago ya se guardó",
        VERSION_CONFLICT: "Esta cuota cambió",
      },
      texts: {
        KEY_CONFLICT:
          "El primer envío ya había llegado, con lo que estaba escrito antes. Revise en Gastos antes de registrar otro pago.",
        VERSION_CONFLICT:
          "Otra persona u otra pestaña la cambió antes. No se guardó nada. Vuelva a leer para ver cuánto falta pagar. Lo que usted escribió sigue aquí.",
        NOT_FOUND: "Salió del gasto en una corrección. No se guardó nada.",
        INVALID_STATE:
          "El valor pasa de lo que falta pagar en esta cuota. No se guardó nada. Revise el valor.",
      },
    },
    receiving: {
      title: "Registrar cobro",
      loading: "Buscando cuánto falta cobrar…",
      gone: "No existe o no es de la liquidación de esta venta.",
      unread: "No se pudo ver cuánto falta cobrar",
      whole: [
        "Esta cuota ya se cobró",
        "Sus cobros están en Gastos, en los días en que entró el dinero.",
      ],
      saved: [
        "Cobro guardado",
        (received, day) =>
          `${received} de esta cuota cuentan como cobrados el ${day}. El valor de la liquidación no cambió.`,
      ],
      since: "Fecha de la liquidación",
      left: "Hoy falta cobrar",
      leftNow: (left) => `Hoy falta cobrar ${left}.`,
      about: "Es lo que falta ahora, con todo lo que ya entró de esta cuota.",
      form: [
        "Lo que se cobró",
        "Registre solo el valor que ya entró. La aplicación no le cobra al comprador ni cambia la liquidación.",
      ],
      amount: "Valor cobrado",
      amountField: "Valor cobrado, en reales",
      day: "Fecha del cobro",
      check: "Revisar cobro",
      final: "Un cobro guardado no se puede deshacer.",
      confirm: "Confirmar cobro",
      doing: "Guardando el cobro…",
      noAmount: "Escriba el valor cobrado.",
      noDay: "Elija la fecha del cobro.",
      over: (left) => `Pasa de lo que falta cobrar, que hoy es ${left}. No se guardó nada.`,
      refused: "El cobro no se guardó",
      titles: {
        NO_ANSWER: "Aún sin confirmación",
        KEY_CONFLICT: "El primer cobro ya se guardó",
        VERSION_CONFLICT: "Esta cuota cambió",
      },
      texts: {
        KEY_CONFLICT:
          "El primer envío ya había llegado, con lo que estaba escrito antes. Revise en la venta antes de registrar otro cobro.",
        VERSION_CONFLICT:
          "Otra persona u otra pestaña registró algo en ella antes. No se guardó nada. Vuelva a leer para ver cuánto falta cobrar. Lo que usted escribió sigue aquí.",
        NOT_FOUND: "Ya no está en las cuentas. No se guardó nada.",
        INVALID_STATE:
          "El valor pasa de lo que falta cobrar en esta cuota. No se guardó nada. Revise el valor.",
      },
    },
  },
);
