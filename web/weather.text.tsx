import { texts } from "./language.js";

export const words = texts(
  {
    toToday: "Voltar para Hoje",
    toAdd: "Voltar para Anotar",
    title: "Tempo",
    loading: "Buscando a previsão…",
    refreshing: "Buscando…",
    /** `when` e as outras horas vêm prontas: “08/06 às 08h”. */
    lastChecked: (when: string) => `Última consulta: ${when}`,
    refresh: "Atualizar",
    openFailed: "Não foi possível abrir a previsão",
    noData: "sem dado",
    lessThan: "menos de 0,1\u00a0mm",
    measured: {
      title: "Chuva medida",
      text: "O que a estação do Incaper já mediu em Ecoporanga. Fica na página deles e não entra nesta previsão.",
      link: "Medição do Incaper",
    },
    warnings: {
      title: "Avisos de perigo",
      text: "Os avisos oficiais ficam na página do INMET. Se ela não abrir, não quer dizer que não há aviso.",
      link: "Avisos do INMET",
    },
    simulated: "Previsão simulada",
    next: "Ecoporanga, próximas 24 horas",
    none: "Sem previsão",
    noneText:
      "Não há previsão para as próximas horas. Toque em Atualizar mais tarde. Você pode continuar anotando.",
    rain: (rain: string) => `${rain} de chuva`,
    total: (rain: string) => (
      <>
        <strong>{rain}</strong> de chuva
      </>
    ),
    window: (start: string, end: string) => `De ${start} até ${end}`,
    windowInside: (start: string, end: string) => `de ${start} até ${end}`,
    unknown: "Total desconhecido",
    ended: (end: string) => `O último total valia até ${end}.`,
    endedInside: (end: string) => `o último valia até ${end}`,
    partial: "Previsão parcial",
    partialText: "Falta uma parte dos dados destas 24 horas.",
    outdated: "Previsão desatualizada",
    outdatedText: (source: string, when: string) =>
      `Fonte: ${source}. Última consulta: ${when}. A previsão pode ter mudado.`,
    today: (day: string) => `Hoje, ${day}`,
    tomorrow: (day: string) => `Amanhã, ${day}`,
    days: "Hoje e próximos 3 dias",
    noChance: "Chance de chuva: sem dado",
    span: (start: string, end: string) => `${start} às ${end}`,
    block: {
      rain: (rain: string) => (
        <>
          {rain}
          <span className="unseen"> de chuva</span>
        </>
      ),
      noRain: "chuva sem dado",
      noTemperature: "temperatura sem dado",
      wind: (speed: string) => `vento ${speed}`,
      noWind: "vento sem dado",
      chance: (chance: string) => `chance de chuva ${chance}`,
      noChance: "chance de chuva sem dado",
    },
    source: {
      title: "Sobre esta previsão",
      simulated: {
        source: "Dados simulados, no formato do MET Norway",
        credit: "Na previsão real: “Baseado em dados do MET Norway”",
      },
      invented: "Os números são inventados. Não servem para decidir o trabalho.",
      name: "Fonte",
      credit: "Crédito",
      license: "Licença",
      realOnly: "Vale para a previsão real.",
      issued: "Emissão",
      checked: "Última consulta",
      expires: "Vale até",
      converted:
        "Em relação à fonte, os horários foram convertidos para a hora de Ecoporanga e a chuva foi somada por período.",
    },
    glance: {
      loading: "Buscando a previsão",
      failed: "Não foi possível buscar a previsão. Abrir o Tempo",
      seeWarnings: "Abra para ver os avisos",
    },
  },
  {
    toToday: "Back to Today",
    toAdd: "Back to Add record",
    title: "Weather",
    loading: "Loading the forecast…",
    refreshing: "Loading…",
    lastChecked: (when) => `Last checked: ${when}`,
    refresh: "Refresh",
    openFailed: "Could not open the forecast",
    noData: "no data",
    lessThan: "less than 0.1\u00a0mm",
    measured: {
      title: "Measured rain",
      text: "What the Incaper station has already measured in Ecoporanga. It is on their page and is not part of this forecast.",
      link: "Incaper measurements",
    },
    warnings: {
      title: "Danger warnings",
      text: "The official warnings are on the INMET page. If it does not open, that does not mean there is no warning.",
      link: "INMET warnings",
    },
    simulated: "Simulated forecast",
    next: "Ecoporanga, next 24 hours",
    none: "No forecast",
    noneText:
      "There is no forecast for the next hours. Tap Refresh later. You can go on adding records.",
    rain: (rain) => `${rain} of rain`,
    total: (rain) => (
      <>
        <strong>{rain}</strong> of rain
      </>
    ),
    window: (start, end) => `From ${start} to ${end}`,
    windowInside: (start, end) => `from ${start} to ${end}`,
    unknown: "Unknown total",
    ended: (end) => `The last total was valid until ${end}.`,
    endedInside: (end) => `the last one was valid until ${end}`,
    partial: "Partial forecast",
    partialText: "Part of the data for these 24 hours is missing.",
    outdated: "Outdated forecast",
    outdatedText: (source, when) =>
      `Source: ${source}. Last checked: ${when}. The forecast may have changed.`,
    today: (day) => `Today, ${day}`,
    tomorrow: (day) => `Tomorrow, ${day}`,
    days: "Today and the next 3 days",
    noChance: "Chance of rain: no data",
    span: (start, end) => `${start} to ${end}`,
    block: {
      rain: (rain) => (
        <>
          {rain}
          <span className="unseen"> of rain</span>
        </>
      ),
      noRain: "no data on rain",
      noTemperature: "no data on temperature",
      wind: (speed) => `wind ${speed}`,
      noWind: "no data on wind",
      chance: (chance) => `chance of rain ${chance}`,
      noChance: "no data on chance of rain",
    },
    source: {
      title: "About this forecast",
      simulated: {
        source: "Simulated data, in the MET Norway format",
        credit: "In the real forecast: “Based on data from MET Norway”",
      },
      invented: "The numbers are made up. Do not use them to decide the work.",
      name: "Source",
      credit: "Credit",
      license: "License",
      realOnly: "Applies to the real forecast.",
      issued: "Issued",
      checked: "Last checked",
      expires: "Valid until",
      converted:
        "Compared with the source, the times were converted to Ecoporanga time and the rain was added up by period.",
    },
    glance: {
      loading: "Loading the forecast",
      failed: "Could not load the forecast. Open Weather",
      seeWarnings: "Open to see the warnings",
    },
  },
  {
    toToday: "Volver a Hoy",
    toAdd: "Volver a Anotar",
    title: "Clima",
    loading: "Buscando el pronóstico…",
    refreshing: "Buscando…",
    lastChecked: (when) => `Última consulta: ${when}`,
    refresh: "Actualizar",
    openFailed: "No se pudo abrir el pronóstico",
    noData: "sin datos",
    lessThan: "menos de 0,1\u00a0mm",
    measured: {
      title: "Lluvia medida",
      text: "Lo que la estación de Incaper ya midió en Ecoporanga. Está en la página de ellos y no entra en este pronóstico.",
      link: "Medición de Incaper",
    },
    warnings: {
      title: "Avisos de peligro",
      text: "Los avisos oficiales están en la página de INMET. Si no abre, no quiere decir que no haya aviso.",
      link: "Avisos de INMET",
    },
    simulated: "Pronóstico simulado",
    next: "Ecoporanga, próximas 24 horas",
    none: "Sin pronóstico",
    noneText:
      "No hay pronóstico para las próximas horas. Toque Actualizar más tarde. Usted puede seguir anotando.",
    rain: (rain) => `${rain} de lluvia`,
    total: (rain) => (
      <>
        <strong>{rain}</strong> de lluvia
      </>
    ),
    window: (start, end) => `Del ${start} al ${end}`,
    windowInside: (start, end) => `del ${start} al ${end}`,
    unknown: "Total desconocido",
    ended: (end) => `El último total valía hasta el ${end}.`,
    endedInside: (end) => `el último valía hasta el ${end}`,
    partial: "Pronóstico parcial",
    partialText: "Falta una parte de los datos de estas 24 horas.",
    outdated: "Pronóstico desactualizado",
    outdatedText: (source, when) =>
      `Fuente: ${source}. Última consulta: ${when}. El pronóstico puede haber cambiado.`,
    today: (day) => `Hoy, ${day}`,
    tomorrow: (day) => `Mañana, ${day}`,
    days: "Hoy y los próximos 3 días",
    noChance: "Probabilidad de lluvia: sin datos",
    span: (start, end) => `${start} a ${end}`,
    block: {
      rain: (rain) => (
        <>
          {rain}
          <span className="unseen"> de lluvia</span>
        </>
      ),
      noRain: "lluvia sin datos",
      noTemperature: "temperatura sin datos",
      wind: (speed) => `viento ${speed}`,
      noWind: "viento sin datos",
      chance: (chance) => `probabilidad de lluvia ${chance}`,
      noChance: "probabilidad de lluvia sin datos",
    },
    source: {
      title: "Sobre este pronóstico",
      simulated: {
        source: "Datos simulados, en el formato de MET Norway",
        credit: "En el pronóstico real: “Basado en datos de MET Norway”",
      },
      invented: "Los números son inventados. No sirven para decidir el trabajo.",
      name: "Fuente",
      credit: "Crédito",
      license: "Licencia",
      realOnly: "Vale para el pronóstico real.",
      issued: "Emisión",
      checked: "Última consulta",
      expires: "Válido hasta",
      converted:
        "Con respecto a la fuente, los horarios se pasaron a la hora de Ecoporanga y la lluvia se sumó por período.",
    },
    glance: {
      loading: "Buscando el pronóstico",
      failed: "No se pudo buscar el pronóstico. Abrir el Clima",
      seeWarnings: "Abra para ver los avisos",
    },
  },
);
