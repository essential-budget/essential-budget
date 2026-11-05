import { z } from "zod";
import { languageSchema } from "./localization.js";
import { entityNameSchema, sortRankSchema } from "./entity-fields.js";

export const onboardingCategoryVersion = 1;
export const onboardingCategorySchema = z.strictObject({
  key: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/),
  parentKey: z
    .string()
    .regex(/^[a-z]+(?:-[a-z]+)*$/)
    .nullable(),
  name: entityNameSchema,
  type: z.enum(["income", "expense"]),
  iconName: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/),
  sortOrder: sortRankSchema,
});
export type OnboardingCategory = z.infer<typeof onboardingCategorySchema>;

// Shared two-level chart. Each created budget owns its editable categories.
const chart = [
  {
    key: "income",
    parentKey: null,
    type: "income",
    iconName: "TrendingUp",
    labels: {
      en: "Income",
      es: "Ingresos",
    },
  },
  {
    key: "housing",
    parentKey: null,
    type: "expense",
    iconName: "House",
    labels: {
      en: "Housing",
      es: "Vivienda",
    },
  },
  {
    key: "rent",
    parentKey: "housing",
    type: "expense",
    iconName: "Building",
    labels: {
      en: "Rent",
      es: "Alquiler",
    },
  },
  {
    key: "maintenance",
    parentKey: "housing",
    type: "expense",
    iconName: "Wrench",
    labels: {
      en: "Maintenance",
      es: "Mantenimiento",
    },
  },
  {
    key: "utilities",
    parentKey: null,
    type: "expense",
    iconName: "Zap",
    labels: {
      en: "Utilities",
      es: "Servicios públicos",
    },
  },
  {
    key: "electric",
    parentKey: "utilities",
    type: "expense",
    iconName: "Zap",
    labels: {
      en: "Electric",
      es: "Electricidad",
    },
  },
  {
    key: "water",
    parentKey: "utilities",
    type: "expense",
    iconName: "Umbrella",
    labels: {
      en: "Water",
      es: "Agua",
    },
  },
  {
    key: "natural-gas",
    parentKey: "utilities",
    type: "expense",
    iconName: "Fuel",
    labels: {
      en: "Natural Gas",
      es: "Gas natural",
    },
  },
  {
    key: "internet",
    parentKey: "utilities",
    type: "expense",
    iconName: "Wifi",
    labels: {
      en: "Internet",
      es: "Internet",
    },
  },
  {
    key: "phone",
    parentKey: "utilities",
    type: "expense",
    iconName: "Phone",
    labels: {
      en: "Phone",
      es: "Teléfono",
    },
  },
  {
    key: "transportation",
    parentKey: null,
    type: "expense",
    iconName: "Car",
    labels: {
      en: "Transportation",
      es: "Transporte",
    },
  },
  {
    key: "gas",
    parentKey: "transportation",
    type: "expense",
    iconName: "Fuel",
    labels: {
      en: "Gas",
      es: "Combustible",
    },
  },
  {
    key: "car-payment",
    parentKey: "transportation",
    type: "expense",
    iconName: "Key",
    labels: {
      en: "Car Payment",
      es: "Pago del automóvil",
    },
  },
  {
    key: "food",
    parentKey: null,
    type: "expense",
    iconName: "UtensilsCrossed",
    labels: {
      en: "Food",
      es: "Alimentación",
    },
  },
  {
    key: "groceries",
    parentKey: "food",
    type: "expense",
    iconName: "ShoppingCart",
    labels: {
      en: "Groceries",
      es: "Comestibles",
    },
  },
  {
    key: "dining-out",
    parentKey: "food",
    type: "expense",
    iconName: "UtensilsCrossed",
    labels: {
      en: "Dining Out",
      es: "Comer fuera",
    },
  },
  {
    key: "insurance",
    parentKey: null,
    type: "expense",
    iconName: "Shield",
    labels: {
      en: "Insurance",
      es: "Seguros",
    },
  },
  {
    key: "health-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "Stethoscope",
    labels: {
      en: "Health Insurance",
      es: "Seguro médico",
    },
  },
  {
    key: "dental-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "Smile",
    labels: {
      en: "Dental Insurance",
      es: "Seguro dental",
    },
  },
  {
    key: "vision-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "Eye",
    labels: {
      en: "Vision Insurance",
      es: "Seguro de visión",
    },
  },
  {
    key: "life-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "Heart",
    labels: {
      en: "Life Insurance",
      es: "Seguro de vida",
    },
  },
  {
    key: "home-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "ShieldCheck",
    labels: {
      en: "Home Insurance",
      es: "Seguro del hogar",
    },
  },
  {
    key: "auto-insurance",
    parentKey: "insurance",
    type: "expense",
    iconName: "Car",
    labels: {
      en: "Auto Insurance",
      es: "Seguro del automóvil",
    },
  },
  {
    key: "healthcare",
    parentKey: null,
    type: "expense",
    iconName: "Pill",
    labels: {
      en: "Healthcare",
      es: "Atención médica",
    },
  },
  {
    key: "medical-care",
    parentKey: "healthcare",
    type: "expense",
    iconName: "CreditCard",
    labels: {
      en: "Medical Care",
      es: "Consultas médicas",
    },
  },
  {
    key: "medications",
    parentKey: "healthcare",
    type: "expense",
    iconName: "Pill",
    labels: {
      en: "Medications",
      es: "Medicamentos",
    },
  },
  {
    key: "services",
    parentKey: null,
    type: "expense",
    iconName: "Users",
    labels: {
      en: "Services",
      es: "Servicios",
    },
  },
  {
    key: "childcare",
    parentKey: "services",
    type: "expense",
    iconName: "Baby",
    labels: {
      en: "Childcare",
      es: "Cuidado infantil",
    },
  },
  {
    key: "personal-services",
    parentKey: "services",
    type: "expense",
    iconName: "Scissors",
    labels: {
      en: "Personal Services",
      es: "Servicios personales",
    },
  },
  {
    key: "home-services",
    parentKey: "services",
    type: "expense",
    iconName: "Trash",
    labels: {
      en: "Home Services",
      es: "Servicios del hogar",
    },
  },
  {
    key: "personal-care",
    parentKey: null,
    type: "expense",
    iconName: "Sparkles",
    labels: {
      en: "Personal Care",
      es: "Cuidado personal",
    },
  },
  {
    key: "fitness",
    parentKey: null,
    type: "expense",
    iconName: "Dumbbell",
    labels: {
      en: "Fitness",
      es: "Actividad física",
    },
  },
  {
    key: "education",
    parentKey: null,
    type: "expense",
    iconName: "GraduationCap",
    labels: {
      en: "Education",
      es: "Educación",
    },
  },
  {
    key: "kids",
    parentKey: null,
    type: "expense",
    iconName: "Baby",
    labels: {
      en: "Kids",
      es: "Niños",
    },
  },
  {
    key: "pets",
    parentKey: null,
    type: "expense",
    iconName: "Dog",
    labels: {
      en: "Pets",
      es: "Mascotas",
    },
  },
  {
    key: "entertainment",
    parentKey: null,
    type: "expense",
    iconName: "Gamepad2",
    labels: {
      en: "Entertainment",
      es: "Entretenimiento",
    },
  },
  {
    key: "subscriptions",
    parentKey: "entertainment",
    type: "expense",
    iconName: "Tv",
    labels: {
      en: "Subscriptions",
      es: "Suscripciones",
    },
  },
  {
    key: "travel",
    parentKey: null,
    type: "expense",
    iconName: "Plane",
    labels: {
      en: "Travel",
      es: "Viajes",
    },
  },
  {
    key: "holiday",
    parentKey: null,
    type: "expense",
    iconName: "Gift",
    labels: {
      en: "Holiday",
      es: "Festividades",
    },
  },
  {
    key: "christmas",
    parentKey: "holiday",
    type: "expense",
    iconName: "Trees",
    labels: {
      en: "Christmas",
      es: "Navidad",
    },
  },
  {
    key: "gifts",
    parentKey: null,
    type: "expense",
    iconName: "Gift",
    labels: {
      en: "Gifts",
      es: "Regalos",
    },
  },
  {
    key: "transfers",
    parentKey: null,
    type: "expense",
    iconName: "FolderKanban",
    labels: {
      en: "Transfers",
      es: "Transferencias",
    },
  },
  {
    key: "emergency-fund",
    parentKey: "transfers",
    type: "expense",
    iconName: "FolderKanban",
    labels: {
      en: "Emergency Fund",
      es: "Fondo de emergencia",
    },
  },
  {
    key: "savings",
    parentKey: "transfers",
    type: "expense",
    iconName: "FolderKanban",
    labels: {
      en: "Savings",
      es: "Ahorros",
    },
  },
] as const;

/** Explicit language and fresh immutable rows keep sample labels deterministic. */
export function onboardingCategories(
  input: unknown,
): readonly Readonly<OnboardingCategory>[] {
  const language = languageSchema.parse(input);
  return Object.freeze(
    chart.map((row, sortOrder) =>
      Object.freeze({
        key: row.key,
        parentKey: row.parentKey,
        name: row.labels[language],
        type: row.type,
        iconName: row.iconName,
        sortOrder: String(sortOrder),
      }),
    ),
  );
}
