export const name = "029_f28";

// O idioma que a própria pessoa escolheu. Vazio até a primeira escolha: aí vale o da tela de entrada.
export const up = `
ALTER TABLE users ADD language text CHECK (language IN ('pt-BR', 'en', 'es'));
`;

export const down = `
ALTER TABLE users DROP COLUMN language;
`;
