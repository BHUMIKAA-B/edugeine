/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef } from 'react';
import { auth, db, signIn, logout } from './lib/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, onSnapshot, setDoc, updateDoc, collection, addDoc, query, orderBy, limit } from 'firebase/firestore';
import { UserProfile, ChatMessage, AppMode, LBISQuestion } from './types';
import { simplifyText, analyzeConcept, getEmotionalSupport, generateStory, generateLBISQuestions, evaluateAnswer } from './lib/gemini';
import { createWorker } from 'tesseract.js';
import ReactMarkdown from 'react-markdown';
import { motion, AnimatePresence } from 'motion/react';
import { 
  BookOpen, 
  Image as ImageIcon, 
  MessageCircle, 
  TreeDeciduous, 
  History, 
  Volume2, 
  VolumeX, 
  Camera, 
  Send,
  Sparkles,
  LogOut,
  User as UserIcon,
  BrainCircuit,
  Languages
} from 'lucide-react';
import { Button } from './components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './components/ui/card';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { ScrollArea } from './components/ui/scroll-area';
import { Badge } from './components/ui/badge';
import { cn } from './lib/utils';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<AppMode>('EduGenie');
  const [loading, setLoading] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [language, setLanguage] = useState<'English' | 'Kannada'>('English');
  
  // EduGenie State
  const [ocrText, setOcrText] = useState('');
  const [simplifiedResult, setSimplifiedResult] = useState('');
  
  // EduWeaver State
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [conceptResult, setConceptResult] = useState('');
  
  // Companion State
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  
  // Story State
  const [storyTopic, setStoryTopic] = useState('');
  const [storyResult, setStoryResult] = useState('');

  // LBIS State
  const [lbisQuestions, setLbisQuestions] = useState<LBISQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(-1);
  const [lbisFeedback, setLbisFeedback] = useState('');
  const [lbisCorrectCount, setLbisCorrectCount] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const ocrInputRef = useRef<HTMLInputElement>(null);
  const weaverInputRef = useRef<HTMLInputElement>(null);

  const handleLogin = async () => {
    if (loginLoading) return;
    setLoginLoading(true);
    try {
      await signIn();
    } catch (error) {
      console.error("Login failed", error);
    } finally {
      setLoginLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u) {
        // Sync profile
        const profileRef = doc(db, 'users', u.uid);
        onSnapshot(profileRef, (snap) => {
          if (snap.exists()) {
            setProfile(snap.data() as UserProfile);
          } else {
            const newProfile: UserProfile = {
              uid: u.uid,
              displayName: u.displayName,
              email: u.email,
              progressPoints: 0,
              incorrectAttempts: 0,
              lastBenchMode: false,
              createdAt: new Date().toISOString(),
            };
            setDoc(profileRef, newProfile);
          }
        });

        // Sync chats
        const chatQuery = query(
          collection(db, 'users', u.uid, 'chats'),
          orderBy('timestamp', 'desc'),
          limit(50)
        );
        onSnapshot(chatQuery, (snap) => {
          const msgs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ChatMessage));
          setChatMessages(msgs.reverse());
        });
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const handleOCR = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setLbisQuestions([]);
    setCurrentQuestionIndex(-1);
    setLbisFeedback('');
    setLbisCorrectCount(0);

    try {
      const worker = await createWorker('eng');
      const { data: { text } } = await worker.recognize(file);
      setOcrText(text);
      await worker.terminate();
      
      const simplified = await simplifyText(text, language, profile?.lastBenchMode);
      setSimplifiedResult(simplified);

      // Generate LBIS Questions
      const questions = await generateLBISQuestions(text);
      setLbisQuestions(questions);
      setCurrentQuestionIndex(0);
      
      // Update progress for scanning
      if (profile) {
        await updateDoc(doc(db, 'users', profile.uid), {
          progressPoints: profile.progressPoints + 10
        });
      }
    } catch (error) {
      console.error("OCR Error:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleLBISAnswer = async (answer: string) => {
    if (currentQuestionIndex === -1 || !lbisQuestions[currentQuestionIndex]) return;
    
    const currentQ = lbisQuestions[currentQuestionIndex];
    setLoading(true);
    try {
      const result = await evaluateAnswer(currentQ.question, answer, currentQ.correctAnswer);
      setLbisFeedback(result.feedback);
      
      if (result.isCorrect) {
        setLbisCorrectCount(prev => prev + 1);
        if (profile) {
          await updateDoc(doc(db, 'users', profile.uid), {
            progressPoints: profile.progressPoints + 20
          });
        }
      } else {
        // Handle incorrect attempt for LBIS
        if (profile) {
          const newAttempts = profile.incorrectAttempts + 1;
          const isLastBench = newAttempts >= 2;
          await updateDoc(doc(db, 'users', profile.uid), {
            incorrectAttempts: newAttempts,
            lastBenchMode: isLastBench
          });
        }
      }

      // Move to next question after a delay
      setTimeout(() => {
        setLbisFeedback('');
        if (currentQuestionIndex < lbisQuestions.length - 1) {
          setCurrentQuestionIndex(prev => prev + 1);
        } else {
          // Quiz finished
          setCurrentQuestionIndex(-2); // Special state for finished
        }
      }, 3000);

    } catch (error) {
      console.error("LBIS Evaluation Error:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64 = (reader.result as string).split(',')[1];
      setSelectedImage(reader.result as string);
      setLoading(true);
      try {
        const result = await analyzeConcept(base64, file.type);
        setConceptResult(result);
        if (profile) {
          await updateDoc(doc(db, 'users', profile.uid), {
            progressPoints: profile.progressPoints + 15
          });
        }
      } catch (error) {
        console.error("Image Analysis Error:", error);
      } finally {
        setLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleChat = async () => {
    if (!chatInput.trim() || !user) return;

    const userMsg: ChatMessage = {
      userId: user.uid,
      role: 'user',
      content: chatInput,
      timestamp: new Date().toISOString()
    };

    setChatInput('');
    await addDoc(collection(db, 'users', user.uid, 'chats'), userMsg);

    setLoading(true);
    try {
      const history = chatMessages.map(m => ({ role: m.role, content: m.content }));
      const response = await getEmotionalSupport(chatInput, history);
      
      const assistantMsg: ChatMessage = {
        userId: user.uid,
        role: 'assistant',
        content: response,
        timestamp: new Date().toISOString()
      };
      await addDoc(collection(db, 'users', user.uid, 'chats'), assistantMsg);
      
      if (isSpeaking) speak(response);
    } catch (error) {
      console.error("Chat Error:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleStory = async () => {
    if (!storyTopic.trim()) return;
    setLoading(true);
    try {
      const result = await generateStory(storyTopic);
      setStoryResult(result);
      if (profile) {
        await updateDoc(doc(db, 'users', profile.uid), {
          progressPoints: profile.progressPoints + 5
        });
      }
    } catch (error) {
      console.error("Story Error:", error);
    } finally {
      setLoading(false);
    }
  };

  const speak = (text: string) => {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  const toggleSpeak = () => {
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    } else {
      setIsSpeaking(true);
    }
  };

  // Struggle Detection Logic
  const handleIncorrectAttempt = async () => {
    if (!profile) return;
    const newAttempts = profile.incorrectAttempts + 1;
    const isLastBench = newAttempts >= 2;
    
    await updateDoc(doc(db, 'users', profile.uid), {
      incorrectAttempts: newAttempts,
      lastBenchMode: isLastBench
    });
  };

  const resetAttempts = async () => {
    if (!profile) return;
    await updateDoc(doc(db, 'users', profile.uid), {
      incorrectAttempts: 0,
      lastBenchMode: false
    });
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-50 flex items-center justify-center p-4 font-sans">
        <Card className="w-full max-w-md border-none shadow-2xl bg-white/80 backdrop-blur-xl">
          <CardHeader className="text-center space-y-4">
            <div className="mx-auto w-16 h-16 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-200">
              <Sparkles className="text-white w-10 h-10" />
            </div>
            <div>
              <CardTitle className="text-3xl font-bold tracking-tight text-neutral-900">EduGenie</CardTitle>
              <CardDescription className="text-neutral-500 mt-2">Your AI-powered learning companion</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-indigo-50 border border-indigo-100 text-center">
                <BookOpen className="w-6 h-6 text-indigo-600 mx-auto mb-2" />
                <span className="text-xs font-semibold text-indigo-900 uppercase tracking-wider">OCR Simplify</span>
              </div>
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-100 text-center">
                <BrainCircuit className="w-6 h-6 text-emerald-600 mx-auto mb-2" />
                <span className="text-xs font-semibold text-emerald-900 uppercase tracking-wider">Concept Map</span>
              </div>
            </div>
            <Button 
              onClick={handleLogin} 
              disabled={loginLoading}
              className="w-full h-12 text-lg font-medium bg-indigo-600 hover:bg-indigo-700 transition-all"
            >
              {loginLoading ? "Connecting..." : "Get Started with Google"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className={cn(
      "min-h-screen flex flex-col md:flex-row bg-bg-cream font-sans transition-colors duration-500",
      profile?.lastBenchMode && "bg-[#fff0f0]"
    )}>
      {/* Sidebar */}
      <aside className="sidebar-natural hidden md:flex">
        <div className="logo text-2xl italic font-serif mb-12 tracking-tight">EduGenie.</div>

        <nav className="flex-1 space-y-0">
          {[
            { id: 'EduGenie', icon: '📖', label: 'Simplifier' },
            { id: 'EduWeaver', icon: '🌍', label: 'EduWeaver' },
            { id: 'Story', icon: '🧠', label: 'Story Mode' },
            { id: 'Companion', icon: '🔊', label: 'Audio Lab' },
            { id: 'Progress', icon: '⚙️', label: 'Settings' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setMode(item.id as AppMode)}
              className={cn(
                "nav-item-natural w-full",
                mode === item.id && "active"
              )}
            >
              <span className="mr-3 text-lg">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="mt-auto pt-6 border-t border-white/10">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center overflow-hidden border border-white/10">
              {user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : <UserIcon className="w-4 h-4 text-bg-cream" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white truncate">{user.displayName}</p>
              <p className="text-xs text-bg-cream/60 truncate">{profile?.progressPoints} Points</p>
            </div>
          </div>
          <Button variant="ghost" onClick={logout} className="w-full justify-start text-bg-cream/60 hover:text-white hover:bg-white/10 p-0 h-auto">
            <LogOut className="w-4 h-4 mr-2" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 md:p-10 overflow-auto">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-8">
          {/* Left Column: Features */}
          <div className="space-y-8">
            <header className="flex justify-between items-end mb-4">
              <div className="welcome-text">
                <h1 className="text-4xl font-serif text-olive-dark">Hello, {user.displayName?.split(' ')[0]}</h1>
              </div>
              <div className="status-badge bg-accent-soft px-4 py-1.5 rounded-full text-[12px] uppercase tracking-wider font-semibold">
                Last Bench Mode: {profile?.lastBenchMode ? "Active" : "Idle"}
              </div>
            </header>

            <AnimatePresence mode="wait">
              <motion.div
                key={mode}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                {mode === 'EduGenie' && (
                  <Card className="bg-white rounded-[24px] p-6 shadow-[0_4px_20px_rgba(0,0,0,0.02)] border-black/5">
                    <div className="flex items-center justify-between mb-6">
                      <div className="flex items-center gap-2">
                        <span className="text-xl">✨</span>
                        <h3 className="text-lg font-serif text-olive-dark">Textbook Simplifier</h3>
                      </div>
                        <div className="flex items-center gap-4">
                          <select 
                            value={language} 
                            onChange={(e) => setLanguage(e.target.value as any)}
                            className="text-sm bg-transparent border-none focus:ring-0 font-medium text-text-muted"
                          >
                            <option value="English">English</option>
                            <option value="Kannada">Kannada</option>
                          </select>
                          <Input 
                            type="file" 
                            accept="image/*" 
                            className="hidden" 
                            onChange={handleOCR} 
                            disabled={loading} 
                            ref={ocrInputRef}
                          />
                          <Button 
                            disabled={loading} 
                            onClick={() => ocrInputRef.current?.click()}
                            className="bg-olive-dark hover:bg-olive-light text-white rounded-full px-6"
                          >
                            <Camera className="w-4 h-4 mr-2" />
                            Scan
                          </Button>
                        </div>
                    </div>
                    
                    {loading && (
                      <div className="h-40 flex flex-col items-center justify-center gap-3 text-text-muted">
                        <div className="w-8 h-8 border-4 border-olive-dark border-t-transparent rounded-full animate-spin" />
                        <p className="text-sm animate-pulse">Simplifying...</p>
                      </div>
                    )}

                    {!loading && simplifiedResult && (
                      <div className="space-y-4">
                        <div className="p-4 bg-[#fafafa] rounded-xl border-l-4 border-accent-soft">
                          <h4 className="text-xs font-bold text-text-muted uppercase tracking-widest mb-2">Original Text</h4>
                          <p className="text-sm text-text-main italic">"{ocrText.substring(0, 150)}..."</p>
                        </div>
                        <div className="text-preview">
                          <b className="text-olive-dark block mb-1">Genie's Version:</b>
                          <div className="prose prose-sm max-w-none">
                            <ReactMarkdown>{simplifiedResult}</ReactMarkdown>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button variant="outline" size="sm" onClick={() => speak(simplifiedResult)} className="rounded-full border-accent-soft text-text-muted">
                            <Volume2 className="w-4 h-4 mr-2" /> Read Aloud
                          </Button>
                          <Button variant="ghost" size="sm" onClick={handleIncorrectAttempt} className="text-red-600 hover:bg-red-50 rounded-full">
                            Still struggling?
                          </Button>
                        </div>

                        {/* LBIS Quiz Section */}
                        {currentQuestionIndex >= 0 && lbisQuestions[currentQuestionIndex] && (
                          <div className="mt-8 p-6 bg-olive-dark/5 rounded-3xl border border-olive-dark/10">
                            <h4 className="text-sm font-bold text-olive-dark uppercase tracking-widest mb-4 flex items-center gap-2">
                              <BrainCircuit className="w-4 h-4" /> LBIS Check: Question {currentQuestionIndex + 1} of {lbisQuestions.length}
                            </h4>
                            <p className="text-lg font-serif text-olive-dark mb-6">{lbisQuestions[currentQuestionIndex].question}</p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {lbisQuestions[currentQuestionIndex].options.map((option, idx) => (
                                <Button
                                  key={idx}
                                  variant="outline"
                                  disabled={loading || !!lbisFeedback}
                                  onClick={() => handleLBISAnswer(option)}
                                  className="justify-start text-left h-auto py-3 px-4 rounded-xl border-accent-soft hover:bg-white hover:border-olive-dark"
                                >
                                  {option}
                                </Button>
                              ))}
                            </div>
                            {lbisFeedback && (
                              <motion.div 
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                className={cn(
                                  "mt-4 p-4 rounded-xl text-sm font-medium",
                                  lbisFeedback.toLowerCase().includes('correct') ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"
                                )}
                              >
                                {lbisFeedback}
                              </motion.div>
                            )}
                          </div>
                        )}

                        {currentQuestionIndex === -2 && (
                          <div className="mt-8 p-6 bg-green-50 rounded-3xl border border-green-100 text-center">
                            <Sparkles className="w-8 h-8 text-green-600 mx-auto mb-3" />
                            <h4 className="text-xl font-serif text-green-800 mb-2">Quiz Completed!</h4>
                            <p className="text-green-700">
                              You got {lbisCorrectCount} out of {lbisQuestions.length} correct. 
                              {lbisCorrectCount === lbisQuestions.length ? " Amazing job! You're a pro!" : " Good effort! Keep learning!"}
                            </p>
                            <Button 
                              variant="outline" 
                              onClick={() => setCurrentQuestionIndex(-1)} 
                              className="mt-4 rounded-full border-green-200 text-green-700 hover:bg-green-100"
                            >
                              Close Quiz
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </Card>
                )}

                {mode === 'EduWeaver' && (
                  <Card className="bg-white rounded-[24px] p-6 shadow-[0_4px_20px_rgba(0,0,0,0.02)] border-black/5">
                    <div className="flex items-center gap-2 mb-6">
                      <span className="text-xl">🌍</span>
                      <h3 className="text-lg font-serif text-olive-dark">EduWeaver</h3>
                    </div>
                    <div className="flex flex-col items-center justify-center border-2 border-dashed border-accent-soft rounded-2xl p-10 transition-colors hover:border-olive-light bg-[#fafafa]">
                      {selectedImage ? (
                        <img src={selectedImage} alt="Preview" className="max-h-64 rounded-lg shadow-md mb-4" />
                      ) : (
                        <ImageIcon className="w-12 h-12 text-accent-soft mb-4" />
                      )}
                      <Input 
                        type="file" 
                        accept="image/*" 
                        className="hidden" 
                        onChange={handleImageUpload} 
                        disabled={loading} 
                        ref={weaverInputRef}
                      />
                      <Button 
                        variant="outline" 
                        disabled={loading} 
                        onClick={() => weaverInputRef.current?.click()}
                        className="rounded-full border-accent-soft text-text-muted"
                      >
                        {selectedImage ? "Change Image" : "Upload Photo"}
                      </Button>
                    </div>

                    {loading && (
                      <div className="flex flex-col items-center gap-3 text-text-muted mt-6">
                        <div className="w-8 h-8 border-4 border-olive-dark border-t-transparent rounded-full animate-spin" />
                        <p className="text-sm">Mapping concepts...</p>
                      </div>
                    )}

                    {!loading && conceptResult && (
                      <div className="text-preview mt-6">
                        <ReactMarkdown>{conceptResult}</ReactMarkdown>
                      </div>
                    )}
                  </Card>
                )}

                {mode === 'Story' && (
                  <Card className="bg-white rounded-[24px] p-6 shadow-[0_4px_20px_rgba(0,0,0,0.02)] border-black/5">
                    <div className="flex items-center gap-2 mb-6">
                      <span className="text-xl">📜</span>
                      <h3 className="text-lg font-serif text-olive-dark">Concept Story</h3>
                    </div>
                    <div className="flex gap-2 mb-6">
                      <Input 
                        placeholder="Topic for your story..." 
                        value={storyTopic}
                        onChange={(e) => setStoryTopic(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleStory()}
                        className="rounded-full border-accent-soft"
                      />
                      <Button onClick={handleStory} disabled={loading || !storyTopic.trim()} className="bg-olive-dark hover:bg-olive-light text-white rounded-full px-6">
                        Build Story
                      </Button>
                    </div>

                    {loading && (
                      <div className="flex flex-col items-center gap-3 text-text-muted py-12">
                        <div className="w-8 h-8 border-4 border-olive-dark border-t-transparent rounded-full animate-spin" />
                        <p className="text-sm">Once upon a time...</p>
                      </div>
                    )}

                    {!loading && storyResult && (
                      <div className="text-preview p-6 relative overflow-hidden">
                        <div className="absolute top-0 right-0 p-4 opacity-5">
                          <History className="w-24 h-24" />
                        </div>
                        <ReactMarkdown>{storyResult}</ReactMarkdown>
                        <Button variant="outline" size="sm" onClick={() => speak(storyResult)} className="mt-6 rounded-full border-accent-soft text-text-muted">
                          <Volume2 className="w-4 h-4 mr-2" /> Listen
                        </Button>
                      </div>
                    )}
                  </Card>
                )}

                {mode === 'Progress' && (
                  <div className="grid gap-6">
                    <Card className="bg-white rounded-[24px] p-6 shadow-[0_4px_20px_rgba(0,0,0,0.02)] border-black/5">
                      <div className="flex items-center gap-2 mb-6">
                        <span className="text-xl">⚙️</span>
                        <h3 className="text-lg font-serif text-olive-dark">Settings & Progress</h3>
                      </div>
                      <div className="space-y-4">
                        {[
                          { label: 'Seedling', min: 0, icon: Sparkles },
                          { label: 'Sprout', min: 100, icon: BrainCircuit },
                          { label: 'Sapling', min: 500, icon: BookOpen },
                          { label: 'Tree', min: 1000, icon: TreeDeciduous },
                        ].map((ach) => (
                          <div key={ach.label} className={cn(
                            "flex items-center gap-4 p-4 rounded-2xl border transition-all",
                            (profile?.progressPoints || 0) >= ach.min 
                              ? "bg-bg-cream border-accent-soft text-olive-dark" 
                              : "bg-white border-black/5 text-text-muted grayscale opacity-50"
                          )}>
                            <div className={cn(
                              "w-10 h-10 rounded-lg flex items-center justify-center",
                              (profile?.progressPoints || 0) >= ach.min ? "bg-white shadow-sm" : "bg-neutral-100"
                            )}>
                              <ach.icon className="w-5 h-5" />
                            </div>
                            <div>
                              <p className="text-sm font-bold">{ach.label}</p>
                              <p className="text-xs opacity-70">{ach.min} Points Required</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Right Column: Companion & Growth */}
          <div className="space-y-8">
            {/* Growth Card */}
            <Card className="bg-white rounded-[32px] p-8 shadow-[0_10px_30px_rgba(0,0,0,0.03)] border-none flex flex-col items-center text-center">
              <div className="tree-container w-[200px] h-[220px] bg-[radial-gradient(circle_at_center_bottom,#f0f0e8_0%,transparent_70%)] flex items-end justify-center mb-5">
                <motion.div 
                  initial={{ scale: 0.5 }}
                  animate={{ scale: 0.8 + (profile?.progressPoints || 0) / 2000 }}
                  className="relative w-10 bg-olive-dark rounded-[40px_40px_0_0]"
                  style={{ height: `${Math.min(150, 40 + (profile?.progressPoints || 0) / 10)}px` }}
                >
                  {/* Leaves */}
                  <div className="absolute w-10 h-6 bg-olive-light rounded-[0_100px_0_100px] top-[30px] -right-[35px] rotate-[20deg]" />
                  <div className="absolute w-11 h-7 bg-olive-light rounded-[100px_0_100px_0] top-[50px] -left-[38px] -rotate-[10deg]" />
                  {(profile?.progressPoints || 0) > 100 && (
                    <div className="absolute w-8 h-5 bg-olive-light rounded-[0_100px_0_100px] top-[10px] -right-[25px] rotate-[10deg]" />
                  )}
                </motion.div>
              </div>
              <div className="growth-meta">
                <h3 className="text-2xl font-serif text-olive-dark mb-2">
                  {(profile?.progressPoints || 0) < 100 ? "Seedling" : (profile?.progressPoints || 0) < 500 ? "Sprout Level" : "Sapling"}
                </h3>
                <p className="text-sm text-text-muted">
                  You've earned {profile?.progressPoints} points. Your tree is growing stronger!
                </p>
              </div>
            </Card>

            {/* Struggle Alert */}
            {profile?.lastBenchMode && (
              <div className="bg-[#fff0f0] border border-[#ffcccc] p-4 rounded-[16px] flex items-center gap-3">
                <div className="w-2.5 h-2.5 bg-[#ff4444] rounded-full animate-pulse" />
                <div className="text-[12px] font-semibold text-[#cc0000]">
                  Struggle Detected: Switching to LBIS Mode
                </div>
                <Button variant="ghost" size="sm" onClick={resetAttempts} className="ml-auto h-6 text-[10px] text-[#cc0000] hover:bg-red-100 p-1">
                  Reset
                </Button>
              </div>
            )}

            {/* Companion Chat */}
            <Card className="bg-olive-dark rounded-[24px] p-6 text-white shadow-xl flex flex-col h-[400px]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-lg font-serif">Companion Friend</h3>
                  <p className="text-[12px] opacity-70">Listening to your mood...</p>
                </div>
                <Button variant="outline" size="sm" onClick={toggleSpeak} className={cn("rounded-full border-white/20 text-white hover:bg-white/10", isSpeaking && "bg-white/20")}>
                  {isSpeaking ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </Button>
              </div>
              
              <ScrollArea className="flex-1 pr-4" ref={scrollRef}>
                <div className="space-y-4">
                  {chatMessages.map((msg, i) => (
                    <div key={i} className={cn(
                      "chat-bubble-natural",
                      msg.role === 'user' ? "ml-auto bg-white/20 rounded-[18px_18px_4px_18px]" : "bg-white/10"
                    )}>
                      {msg.content}
                    </div>
                  ))}
                  {loading && (
                    <div className="chat-bubble-natural bg-white/5 animate-pulse">...</div>
                  )}
                </div>
              </ScrollArea>

              <div className="mt-4 relative">
                <Input 
                  placeholder="Talk to me..." 
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleChat()}
                  className="rounded-full bg-white/20 border-none text-white placeholder:text-white/50 pr-12"
                />
                <Button 
                  size="icon" 
                  onClick={handleChat} 
                  disabled={loading || !chatInput.trim()} 
                  className="absolute right-1 top-1 w-8 h-8 rounded-full bg-white text-olive-dark hover:bg-bg-cream"
                >
                  <Send className="w-4 h-4" />
                </Button>
              </div>

              <div className="audio-wave flex gap-1 h-5 items-center mt-3">
                {[12, 18, 10, 15, 8].map((h, i) => (
                  <motion.div 
                    key={i}
                    animate={{ height: isSpeaking ? [h, h*1.5, h] : h }}
                    transition={{ repeat: Infinity, duration: 0.5, delay: i * 0.1 }}
                    className="w-0.5 bg-white rounded-full" 
                  />
                ))}
                <span className="text-[10px] ml-2 opacity-80">Friendly Voice Active</span>
              </div>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
