import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export const model = "gemini-3-flash-preview";

export async function simplifyText(text: string, language: 'English' | 'Kannada' = 'English', isLastBenchMode: boolean = false) {
  const prompt = `Simplify the following textbook content for a student. 
  ${isLastBenchMode ? "The student is struggling significantly. Use extremely simple language, broken down into very small steps, and use a very encouraging tone." : "Provide a simple explanation, key points, and a real-world analogy."}
  Language: ${language}.
  
  Content:
  ${text}`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
  });

  return response.text;
}

export async function analyzeConcept(base64Image: string, mimeType: string) {
  const prompt = "Analyze this image and identify the scientific concepts shown. Map them to a typical school curriculum and explain them simply.";
  
  const response = await ai.models.generateContent({
    model,
    contents: {
      parts: [
        { inlineData: { data: base64Image, mimeType } },
        { text: prompt }
      ]
    },
  });

  return response.text;
}

export async function getEmotionalSupport(message: string, history: { role: string, content: string }[]) {
  const systemInstruction = "You are a friendly, empathetic AI companion for students. Your goal is to provide emotional support, encourage them when they feel low, and celebrate their progress. Speak like a warm, supportive friend.";
  
  const response = await ai.models.generateContent({
    model,
    contents: [
      ...history.map(h => ({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.content }] })),
      { role: 'user', parts: [{ text: message }] }
    ],
    config: { systemInstruction }
  });

  return response.text;
}

export async function generateStory(topic: string) {
  const prompt = `Build a short, engaging story to help a student understand the topic: "${topic}". Use characters and a narrative to explain the core concepts.`;
  
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
  });

  return response.text;
}

export async function generateLBISQuestions(text: string) {
  const prompt = `Based on the following textbook content, generate 3 simple multiple-choice questions to test a student's understanding. 
  Return the response as a JSON array of objects, each with 'question', 'options' (array of 4 strings), and 'correctAnswer' (string matching one of the options).
  
  Content:
  ${text}`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    }
  });

  return JSON.parse(response.text);
}

export async function evaluateAnswer(question: string, studentAnswer: string, correctAnswer: string) {
  const prompt = `Question: ${question}
  Correct Answer: ${correctAnswer}
  Student Answer: ${studentAnswer}
  
  Evaluate if the student's answer is correct. Return a JSON object with 'isCorrect' (boolean) and 'feedback' (string).`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    }
  });

  return JSON.parse(response.text);
}
