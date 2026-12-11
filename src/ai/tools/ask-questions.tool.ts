import {
  createQuestionTool,
} from '@anvia/core/tool';

export const askQuestionsTool =
  createQuestionTool({
    name: 'ask_questions',

    description: `
      Ask structured clinical questions to collect
      missing information from the user.

      Base discriminative questions on retrieved
      disease characteristics.

      Prioritize emergency signs and information
      that could meaningfully change the assessment.

      Ask only relevant questions.

      Do not repeat questions already answered.

      Include an unknown option where appropriate.

      Use the user's language.

      Respect the remaining clarification rounds.

      Never delay emergency veterinary attention.
    `,
  });