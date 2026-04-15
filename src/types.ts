export interface UserProfile {
  uid: string;
  displayName: string | null;
  email: string | null;
  progressPoints: number;
  incorrectAttempts: number;
  lastBenchMode: boolean;
  createdAt: string;
}

export interface ChatMessage {
  id?: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export type AppMode = 'EduGenie' | 'EduWeaver' | 'Companion' | 'Story' | 'Progress';

export interface LBISQuestion {
  question: string;
  options: string[];
  correctAnswer: string;
}
