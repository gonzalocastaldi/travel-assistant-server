const str = { type: 'string' };
const num = { type: 'number' };

const flightOfferSchema = {
  type: 'object',
  properties: {
    option: { type: 'integer' },
    airlineCode: str,
    airlineName: str,
    flightNumbers: { type: 'array', items: str },
    departureAirport: str,
    departureDate: str,
    departureTime: str,
    arrivalAirport: str,
    arrivalDate: str,
    arrivalTime: str,
    via: { type: 'array', items: str },
    durationMinutes: { type: 'integer' },
    price: str,
    currency: str,
    brand: str,
    returnLeg: {
      type: 'object',
      properties: {
        flightNumbers: { type: 'array', items: str },
        departureDate: str, departureTime: str,
        arrivalDate: str, arrivalTime: str,
        via: { type: 'array', items: str },
      },
    },
  },
  required: ['option', 'airlineCode', 'flightNumbers', 'departureAirport', 'departureDate', 'departureTime', 'arrivalAirport', 'arrivalDate', 'arrivalTime', 'price', 'currency'],
};

/** UI tools (Anthropic format). They are rendered by the client, not executed against Sabre. */
export const uiTools = [
  {
    name: 'ui_request_form',
    description: 'Muestra un formulario al usuario para recolectar datos estructurados. Termina el turno después.',
    input_schema: {
      type: 'object',
      properties: {
        title: str,
        description: str,
        submitLabel: str,
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: str,
              label: str,
              type: { type: 'string', enum: ['text', 'textarea', 'email', 'tel', 'date', 'number', 'select', 'airport', 'password'] },
              required: { type: 'boolean' },
              placeholder: str,
              defaultValue: str,
              options: { type: 'array', items: { type: 'object', properties: { value: str, label: str }, required: ['value', 'label'] } },
              group: { type: 'string', description: 'Sección del formulario, p.ej. "Pasajero", "Pago"' },
            },
            required: ['name', 'label', 'type'],
          },
        },
      },
      required: ['title', 'fields'],
    },
  },
  {
    name: 'ui_show_flight_offers',
    description: 'Renderiza ofertas de vuelo resueltas como tarjetas seleccionables.',
    input_schema: {
      type: 'object',
      properties: {
        route: { type: 'string', description: 'p.ej. "MIA → DFW · 09 dic 2026 · 1 adulto"' },
        offers: { type: 'array', items: flightOfferSchema },
      },
      required: ['offers'],
    },
  },
  {
    name: 'ui_show_booking',
    description: 'Muestra la tarjeta de una reserva Sabre (se consulta /getBooking automáticamente).',
    input_schema: {
      type: 'object',
      properties: { confirmationId: str },
      required: ['confirmationId'],
    },
  },
  {
    name: 'ui_show_postsale_evaluation',
    description: 'Muestra la evaluación conjunta aéreo + hotel de opciones de cambio/reembolso, con costos, reintegros y riesgos de ADM. Termina el turno después.',
    input_schema: {
      type: 'object',
      properties: {
        confirmationId: str,
        currency: str,
        summary: { type: 'string', description: 'Resumen de 1–2 líneas de la situación.' },
        air: {
          type: 'object',
          properties: {
            fareBasis: str,
            refundable: { type: 'boolean' },
            changePenalty: num,
            refundPenalty: num,
            residualValue: num,
            voidEligible: { type: 'boolean' },
            notes: str,
          },
        },
        hotel: {
          type: 'object',
          properties: {
            name: str,
            checkIn: str,
            checkOut: str,
            refundable: { type: 'boolean' },
            cancelDeadline: str,
            cancelPenalty: num,
            notes: str,
          },
        },
        options: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: str,
              title: str,
              type: { type: 'string', enum: ['exchange', 'refund', 'mixed', 'keep'] },
              airAction: str,
              hotelAction: str,
              totalCost: num,
              totalRefund: num,
              recommended: { type: 'boolean' },
              rationale: str,
            },
            required: ['id', 'title', 'type', 'totalCost', 'totalRefund'],
          },
        },
        admRisks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              severity: { type: 'string', enum: ['alta', 'media', 'baja'] },
              issue: str,
              mitigation: str,
            },
            required: ['severity', 'issue', 'mitigation'],
          },
        },
      },
      required: ['currency', 'options'],
    },
  },
  {
    name: 'ui_request_confirmation',
    description: 'Pide al usuario que apruebe explícitamente las acciones que modifican la reserva. Obligatorio antes de cualquier exchange/refund/cancel/fulfill. Termina el turno después.',
    input_schema: {
      type: 'object',
      properties: {
        title: str,
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: { component: { type: 'string', enum: ['aéreo', 'hotel'] }, description: str },
            required: ['component', 'description'],
          },
        },
        financialImpact: { type: 'string', description: 'p.ej. "Costo USD 150 · Reintegro USD 0"' },
      },
      required: ['title', 'actions'],
    },
  },
  {
    name: 'ui_show_adm_report',
    description: 'Muestra el análisis de ADMs: totales, distribución por categoría, veredicto por ADM y recomendaciones. Termina el turno después.',
    input_schema: {
      type: 'object',
      properties: {
        currency: str,
        totals: {
          type: 'object',
          properties: { count: { type: 'integer' }, amount: num, disputableAmount: num },
          required: ['count', 'amount'],
        },
        byCategory: {
          type: 'array',
          items: { type: 'object', properties: { category: str, count: { type: 'integer' }, amount: num }, required: ['category', 'count', 'amount'] },
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              admNumber: str,
              airline: str,
              ticketNumber: str,
              confirmationId: str,
              amount: num,
              category: str,
              verdict: { type: 'string', enum: ['dispute', 'accept', 'investigate'] },
              evidence: str,
            },
            required: ['admNumber', 'amount', 'category', 'verdict'],
          },
        },
        rootCauses: { type: 'array', items: str },
        recommendations: { type: 'array', items: str },
      },
      required: ['currency', 'totals', 'items'],
    },
  },
];

/** UI tools that end the assistant turn and wait for user input. */
export const TURN_ENDING_UI = new Set(['ui_request_form', 'ui_show_flight_offers', 'ui_show_postsale_evaluation', 'ui_request_confirmation', 'ui_show_adm_report']);
