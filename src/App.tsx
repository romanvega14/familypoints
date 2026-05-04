/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo, FormEvent, useRef } from 'react';
import { 
  Plus, 
  Trash2, 
  Trophy, 
  User as UserIcon, 
  Users, 
  Award, 
  Star,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  Calendar,
  LogOut,
  Mail,
  Lock,
  Loader2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  onAuthStateChanged, 
  signOut, 
  User 
} from 'firebase/auth';
import { 
  doc, 
  getDoc, 
  setDoc, 
  updateDoc, 
  collection, 
  onSnapshot, 
  deleteDoc,
  query,
  where,
  arrayUnion,
  arrayRemove
} from 'firebase/firestore';
import { auth, db } from './lib/firebase';

// --- Types ---

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

type Role = 'parent' | 'child';

interface Task {
  id: string;
  title: string;
  points: number;
  icon: string;
  assignedTo?: string[]; // Child IDs, empty/null means all
  activeDays?: number[]; // [0-6], empty/null means all
}

interface Child {
  id: string;
  name: string;
  birthDate: string; // ISO string
  currentPoints: number;
  targetPoints: number;
  rewardName: string;
  avatar: string;
  color: string;
  completions: Record<string, boolean>; // key: YYYY-MM-DD_taskId
  history: Record<string, number>; // key: YYYY-MM-DD, value: total points earned
}

// --- Utils ---

const getTodayKey = () => new Date().toISOString().split('T')[0];

const getDateKey = (date: Date) => date.toISOString().split('T')[0];

const DAYS_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DAY_SHORT = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];

const getWeekDates = (baseDate: string) => {
  const now = new Date(baseDate + 'T12:00:00');
  const day = now.getDay(); // 0 is Sunday
  const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Adjust to Monday
  const monday = new Date(now.setDate(diff));
  
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
};

const calculateAge = (birthDate: string) => {
  const birth = new Date(birthDate);
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) {
    age--;
  }
  return age;
};

interface AppState {
  role: Role;
  selectedChildId: string | null;
  selectedDate: string; // YYYY-MM-DD
  children: Child[];
  tasks: Task[];
}

// --- Constants ---

const STORAGE_KEY = 'family_points_data_v5';

const DEFAULT_TASKS: Task[] = [
  { id: '1', title: 'Hacer la cama', points: 10, icon: '🛏️', assignedTo: [], activeDays: [] },
  { id: '2', title: 'Poner la mesa', points: 5, icon: '🍽️', assignedTo: [], activeDays: [] },
  { id: '3', title: 'Recoger juguetes', points: 15, icon: '🧸', assignedTo: [], activeDays: [] },
];

const INITIAL_STATE: AppState = {
  role: 'parent',
  selectedChildId: null,
  selectedDate: getTodayKey(),
  children: [],
  tasks: DEFAULT_TASKS,
};

const AVATARS = ['🍭', '🚀', '🎨', '⚽', '🦄', '🎮', '🍕', '🦁', '🐱', '🦊', '🦖', '🏀', '🎸', '🍦', '🚲'];
const CHILD_COLORS = [
  { name: 'Indigo', value: 'bg-indigo-600', text: 'text-indigo-600', border: 'border-indigo-600', light: 'bg-indigo-50' },
  { name: 'Rose', value: 'bg-rose-500', text: 'text-rose-500', border: 'border-rose-500', light: 'bg-rose-50' },
  { name: 'Amber', value: 'bg-amber-500', text: 'text-amber-500', border: 'border-amber-500', light: 'bg-amber-50' },
  { name: 'Emerald', value: 'bg-emerald-500', text: 'text-emerald-500', border: 'border-emerald-500', light: 'bg-emerald-50' },
  { name: 'Sky', value: 'bg-sky-500', text: 'text-sky-500', border: 'border-sky-500', light: 'bg-sky-50' },
  { name: 'Violet', value: 'bg-violet-500', text: 'text-violet-500', border: 'border-violet-500', light: 'bg-violet-50' },
];
const SUGGESTED_TASKS = [
  { title: 'Cepillarse los dientes', points: 5, icon: '🦷' },
  { title: 'Ducharse', points: 10, icon: '🚿' },
  { title: 'Leer 20 minutos', points: 15, icon: '📚' },
  { title: 'Comer verdura', points: 10, icon: '🥦' },
  { title: 'Sacar la basura', points: 10, icon: '🗑️' },
  { title: 'Hacer deberes', points: 20, icon: '📝' },
  { title: 'Recoger habitación', points: 15, icon: '🧸' },
  { title: 'Poner la mesa', points: 5, icon: '🍽️' },
];

const TASK_EMOJIS = ['🧹', '🍽️', '🛏️', '🧸', '🗑️', '🐕', '📚', '🥦', '🦷', '🚿', '🪴', '🏃', '🧺', '🧼', '🥣', '🛒'];

const generateId = () => {
  try {
    return crypto.randomUUID();
  } catch (e) {
    return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
  }
};

// --- Components ---

const AuthScreen = ({ onAuthSuccess }: { onAuthSuccess: () => void }) => {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        // Initialize family doc
        await setDoc(doc(db, 'families', userCredential.user.uid), {
          tasks: DEFAULT_TASKS
        });
      }
      onAuthSuccess();
    } catch (err: any) {
      setError(err.message || 'Error al autenticar');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-md w-full bg-white p-8 rounded-[2.5rem] shadow-xl border border-slate-100"
      >
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-indigo-600 rounded-[1.5rem] flex items-center justify-center text-white shadow-lg mx-auto mb-4 italic font-black text-3xl">
            F
          </div>
          <h1 className="text-2xl font-black text-slate-800">FamilyPoints</h1>
          <p className="text-slate-500 font-medium">Educa con motivación y alegría</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase text-slate-400 block px-1">Email</label>
            <div className="relative">
              <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                placeholder="tu@email.com"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-black uppercase text-slate-400 block px-1">Contraseña</label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-12 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                placeholder="••••••••"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-100 text-rose-600 text-xs font-bold rounded-xl">
              {error}
            </div>
          )}

          <button 
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black shadow-lg shadow-indigo-100 transition-all flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 className="animate-spin" /> : (isLogin ? 'Entrar' : 'Registrarse')}
          </button>
        </form>

        <div className="mt-8 text-center">
          <button 
            onClick={() => setIsLogin(!isLogin)}
            className="text-sm font-bold text-slate-500 hover:text-indigo-600 transition-colors"
          >
            {isLogin ? '¿No tienes cuenta? Regístrate' : '¿Ya tienes cuenta? Inicia sesión'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

const ProgressBar = ({ current, total, color = 'bg-blue-500', height = 'h-6' }: { current: number; total: number; color?: string; height?: string }) => {
  const percentage = Math.min(100, Math.max(0, (current / total) * 100));
  
  return (
    <div className={`w-full ${height} bg-slate-200 rounded-full overflow-hidden border border-white shadow-inner relative`}>
      <motion.div 
        className={`h-full ${percentage >= 100 ? 'bg-emerald-500' : color}`}
        initial={{ width: 0 }}
        animate={{ width: `${percentage}%` }}
        transition={{ type: 'spring', stiffness: 50, damping: 20 }}
      />
      <div className="absolute inset-0 flex items-center justify-center font-bold text-[10px] uppercase tracking-tighter text-slate-800">
        {current} / {total}
      </div>
    </div>
  );
};

const StatsView = ({ child }: { child: Child }) => {
  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'yearly'>('weekly');
  const history = child.history || {};
  
  const getPointsBetween = (start: Date, end: Date) => {
    let total = 0;
    Object.entries(history).forEach(([dateStr, points]) => {
      const d = new Date(dateStr);
      // Normalized time for comparison
      const dCompare = d.getTime();
      if (dCompare >= start.getTime() && dCompare <= end.getTime()) {
        total += points;
      }
    });
    return total;
  };

  const now = new Date();
  
  // Weekly (Mon-Sun)
  const getWeeklyRange = () => {
    const start = new Date(now);
    const day = now.getDay();
    const diff = now.getDate() - day + (day === 0 ? -6 : 1);
    start.setDate(diff);
    start.setHours(0,0,0,0);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23,59,59,999);
    return { start, end };
  };
  
  // Monthly
  const getMonthlyRange = () => {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return { start, end };
  };
  
  // Yearly
  const getYearlyRange = () => {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    return { start, end };
  };

  const weeklyRange = getWeeklyRange();
  const monthlyRange = getMonthlyRange();
  const yearlyRange = getYearlyRange();

  const weeklyPts = getPointsBetween(weeklyRange.start, weeklyRange.end);
  const monthlyPts = getPointsBetween(monthlyRange.start, monthlyRange.end);
  const yearlyPts = getPointsBetween(yearlyRange.start, yearlyRange.end);

  // Data for chart based on selected period
  const chartData = useMemo(() => {
    if (period === 'weekly') {
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weeklyRange.start);
        d.setDate(d.getDate() + i);
        const key = d.toISOString().split('T')[0];
        return {
          name: DAY_SHORT[d.getDay()],
          points: history[key] || 0,
          fullDate: key
        };
      });
    } else if (period === 'monthly') {
      // Group by weeks or just show days of month? Let's show days but maybe skip some labels if too many
      // Improved: show last 30 days
      return Array.from({ length: 30 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (29 - i));
        const key = d.toISOString().split('T')[0];
        return {
          name: d.getDate().toString(),
          points: history[key] || 0,
          fullDate: key
        };
      });
    } else {
      // Yearly: show by months
      return Array.from({ length: 12 }, (_, i) => {
        const d = new Date(now.getFullYear(), i, 1);
        let totalMonth = 0;
        const monthStart = new Date(now.getFullYear(), i, 1);
        const monthEnd = new Date(now.getFullYear(), i + 1, 0);
        Object.entries(history).forEach(([dateStr, points]) => {
          const entryDate = new Date(dateStr);
          if (entryDate >= monthStart && entryDate <= monthEnd) totalMonth += points;
        });
        return {
          name: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][i],
          points: totalMonth,
          fullDate: `${now.getFullYear()}-${i + 1}`
        };
      });
    }
  }, [history, period]);

  const childColor = CHILD_COLORS.find(c => c.value === child.color) || CHILD_COLORS[0];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <button 
          onClick={() => setPeriod('weekly')}
          className={`p-2 sm:p-3 rounded-2xl border transition-all text-center ${
            period === 'weekly' ? `${childColor.light} ${childColor.border} shadow-sm` : 'bg-slate-50 border-slate-100'
          }`}
        >
          <p className="text-[9px] font-black uppercase text-slate-400">Semanal</p>
          <p className={`text-sm sm:text-xl font-black ${period === 'weekly' ? childColor.text : 'text-slate-400'}`}>{weeklyPts}</p>
        </button>
        <button 
          onClick={() => setPeriod('monthly')}
          className={`p-2 sm:p-3 rounded-2xl border transition-all text-center ${
            period === 'monthly' ? `${childColor.light} ${childColor.border} shadow-sm` : 'bg-slate-50 border-slate-100'
          }`}
        >
          <p className="text-[9px] font-black uppercase text-slate-400">Mensual</p>
          <p className={`text-sm sm:text-xl font-black ${period === 'monthly' ? childColor.text : 'text-slate-400'}`}>{monthlyPts}</p>
        </button>
        <button 
          onClick={() => setPeriod('yearly')}
          className={`p-2 sm:p-3 rounded-2xl border transition-all text-center ${
            period === 'yearly' ? `${childColor.light} ${childColor.border} shadow-sm` : 'bg-slate-50 border-slate-100'
          }`}
        >
          <p className="text-[9px] font-black uppercase text-slate-400">Anual</p>
          <p className={`text-sm sm:text-xl font-black ${period === 'yearly' ? childColor.text : 'text-slate-400'}`}>{yearlyPts}</p>
        </button>
      </div>
      
      <div className="bg-slate-50 p-4 rounded-3xl border border-slate-100 h-48 sm:h-56">
         <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis 
                dataKey="name" 
                axisLine={false} 
                tickLine={false} 
                tick={{ fontSize: 9, fontWeight: 700, fill: '#94a3b8' }} 
              />
              <YAxis hide />
              <Tooltip 
                cursor={{ fill: 'transparent' }}
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    return (
                      <div className="bg-white p-2 rounded-lg border border-slate-200 shadow-xl text-[10px] font-bold">
                        {payload[0].value} PUNTOS
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar dataKey="points" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, index) => (
                  <Cell 
                    key={`cell-${index}`} 
                    fill={entry.points > 0 ? (childColor.value.includes('indigo') ? '#4f46e5' : 
                                             childColor.value.includes('rose') ? '#f43f5e' :
                                             childColor.value.includes('amber') ? '#f59e0b' :
                                             childColor.value.includes('emerald') ? '#10b981' :
                                             childColor.value.includes('sky') ? '#0ea5e9' :
                                             childColor.value.includes('violet') ? '#8b5cf6' : '#4f46e5') : '#e2e8f0'} 
                  />
                ))}
              </Bar>
            </BarChart>
         </ResponsiveContainer>
      </div>
    </div>
  );
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' } | null>(null);

  // Toast auto-hide
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const [childTab, setChildTab] = useState<'tasks' | 'stats'>('tasks');
  const [newChild, setNewChild] = useState({ 
    name: '', 
    birthDate: new Date().toISOString().split('T')[0], 
    avatar: AVATARS[0], 
    color: CHILD_COLORS[0].value 
  });
  const [newTask, setNewTask] = useState<Omit<Task, 'id'>>({ 
    title: '', 
    points: 5, 
    icon: TASK_EMOJIS[0],
    assignedTo: [],
    activeDays: []
  });

  // Auth Listener
  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthLoading(false);
    });
  }, []);

  // Firestore Sync
  useEffect(() => {
    if (!user) {
      setState(INITIAL_STATE);
      return;
    }

    // Sync Family (Tasks)
    const unsubFamily = onSnapshot(doc(db, 'families', user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const firestoreTasks = Array.isArray(data.tasks) ? data.tasks : [];
        // No longer fallback to DEFAULT_TASKS reactively if length is 0
        // This allows users to actually have an empty task list
        setState(prev => ({ ...prev, tasks: firestoreTasks }));
      } else {
        // Document does not exist yet - Seed it with defaults
        console.log('Seeding family document with default tasks...');
        setDoc(doc(db, 'families', user.uid), { tasks: DEFAULT_TASKS }, { merge: true })
          .catch(err => console.error('Error seeding defaults:', err));
        setState(prev => ({ ...prev, tasks: DEFAULT_TASKS }));
      }
    }, (err) => handleFirestoreError(err, OperationType.GET, `families/${user.uid}`));

    // Sync Children
    const unsubChildren = onSnapshot(collection(db, 'families', user.uid, 'children'), (snap) => {
      const children: Child[] = [];
      snap.forEach(d => {
        children.push({ ...d.data(), id: d.id } as Child);
      });
      setState(prev => {
        const next = { ...prev, children };
        if (!prev.selectedChildId && children.length > 0) {
          next.selectedChildId = children[0].id;
        }
        return next;
      });
    }, (err) => handleFirestoreError(err, OperationType.GET, `families/${user.uid}/children`));

    return () => {
      unsubFamily();
      unsubChildren();
    };
  }, [user]);

  // Derived state
  const selectedChild = useMemo(() => 
    state.children.find(c => c.id === state.selectedChildId) || null
  , [state.children, state.selectedChildId]);

  const weekDates = useMemo(() => getWeekDates(state.selectedDate), [state.selectedDate]);

  // Handlers
  const addChild = async () => {
    if (!newChild.name.trim() || !user) return;
    const childId = generateId(); // Use unified ID generator
    const child: Child = {
      id: childId,
      ...newChild,
      currentPoints: 0,
      targetPoints: 100,
      rewardName: 'Premio sorpresa 🎁',
      completions: {},
      history: {},
    };
    
    // Optimistic update
    setState(prev => ({ ...prev, children: [...prev.children, child] }));
    
    try {
      await setDoc(doc(db, 'families', user.uid, 'children', childId), child);
      setToast({ message: `${child.name} añadido correctamente`, type: 'success' });
      setNewChild({ 
        name: '', 
        birthDate: new Date().toISOString().split('T')[0], 
        avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)],
        color: CHILD_COLORS[Math.floor(Math.random() * CHILD_COLORS.length)].value 
      });
    } catch (err) {
      // Rollback optimistic update on error
      setState(prev => ({ ...prev, children: prev.children.filter(c => c.id !== childId) }));
      handleFirestoreError(err, OperationType.WRITE, `families/${user.uid}/children/${childId}`);
    }
  };

  const removeChild = async (id: string) => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, 'families', user.uid, 'children', id));
      if (state.selectedChildId === id) {
        setState(prev => ({ ...prev, selectedChildId: prev.children.find(c => c.id !== id)?.id || null }));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `families/${user.uid}/children/${id}`);
    }
  };

  const updateChild = async (id: string, updates: Partial<Child>) => {
    if (!user) return;
    try {
      await setDoc(doc(db, 'families', user.uid, 'children', id), updates, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `families/${user.uid}/children/${id}`);
    }
  };

  const addTask = async (taskFromSug?: Partial<Task>) => {
    if (!user) return;
    
    // Explicitly construct the task. If it's a suggestion, we ignore form state to avoid confusion.
    const taskToAdd: Task = {
      id: generateId(),
      title: (taskFromSug?.title || newTask.title || '').trim(),
      points: Number(taskFromSug?.points || newTask.points) || 5,
      icon: taskFromSug?.icon || newTask.icon || '📝',
      assignedTo: taskFromSug ? [] : [...(newTask.assignedTo || [])],
      activeDays: taskFromSug ? [] : [...(newTask.activeDays || [])]
    };

    if (!taskToAdd.title) {
      setToast({ message: 'La tarea necesita un nombre', type: 'error' });
      return;
    }

    try {
      const familyRef = doc(db, 'families', user.uid);
      
      // Optimistic update to UI state
      setState(prev => ({ 
        ...prev, 
        tasks: [...prev.tasks, taskToAdd] 
      }));

      await setDoc(familyRef, {
        tasks: arrayUnion(taskToAdd)
      }, { merge: true });
      
      setToast({ message: `¡Tarea "${taskToAdd.title}" añadida!`, type: 'success' });

      // Reset form if manual entry
      if (!taskFromSug) {
        setNewTask({ 
          title: '', 
          points: 5, 
          icon: TASK_EMOJIS[Math.floor(Math.random() * TASK_EMOJIS.length)],
          assignedTo: [],
          activeDays: []
        });
      }
    } catch (err) {
      console.error('Error adding task:', err);
      // Rollback optimistic update on error
      setState(prev => ({ 
        ...prev, 
        tasks: prev.tasks.filter(t => t.id !== taskToAdd.id) 
      }));
      setToast({ message: 'Error al conectar con la base de datos', type: 'error' });
      handleFirestoreError(err, OperationType.UPDATE, `families/${user.uid}`);
    }
  };

  const removeTask = async (id: string) => {
    if (!user) return;
    const taskToRemove = state.tasks.find(t => t.id === id);
    if (!taskToRemove) return;
    
    try {
      await updateDoc(doc(db, 'families', user.uid), {
        tasks: arrayRemove(taskToRemove)
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `families/${user.uid}`);
    }
  };

  const completeTask = async (task: Task) => {
    if (!selectedChild || !user) return;
    const dateKey = state.selectedDate;
    const completionKey = `${dateKey}_${task.id}`;
    
    if (selectedChild.completions?.[completionKey]) return;

    const newCompletions = { ...(selectedChild.completions || {}), [completionKey]: true };
    const newHistory = { ...(selectedChild.history || {}) };
    newHistory[dateKey] = (newHistory[dateKey] || 0) + task.points;
    
    await updateChild(selectedChild.id, { 
      currentPoints: selectedChild.currentPoints + task.points,
      completions: newCompletions,
      history: newHistory
    });
  };

  const resetChildPoints = (id: string) => {
    updateChild(id, { currentPoints: 0, completions: {} });
  };

  const updateSetting = (key: keyof AppState, value: any) => {
    setState(prev => ({ ...prev, [key]: value }));
  };

  const handleLogout = () => signOut(auth);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="animate-spin text-indigo-600" size={48} />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthSuccess={() => {}} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div 
            initial={{ opacity: 0, y: 50, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 50, x: '-50%' }}
            className={`fixed bottom-6 left-1/2 px-6 py-3 rounded-2xl shadow-2xl z-[60] font-bold text-sm flex items-center gap-3 ${
              toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
            }`}
          >
            <span className="text-lg">{toast.type === 'success' ? '✅' : '❌'}</span>
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 px-4 py-3 shadow-sm">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 bg-indigo-600 rounded-xl flex items-center justify-center text-white shadow-lg shadow-indigo-100 italic font-black text-xl">
              F
            </div>
            <h1 className="text-lg font-bold tracking-tight text-slate-800 hidden sm:block">FamilyPoints</h1>
          </div>

          <div className="flex items-center gap-4">
            <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
              <button
                onClick={() => updateSetting('role', 'child')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold transition-all ${
                  state.role === 'child' 
                    ? 'bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200' 
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <UserIcon size={16} />
                Niño
              </button>
              <button
                onClick={() => updateSetting('role', 'parent')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold transition-all ${
                  state.role === 'parent' 
                    ? 'bg-white text-indigo-600 shadow-sm ring-1 ring-slate-200' 
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Users size={16} />
                Padre
              </button>
            </div>
            
            <button 
              onClick={handleLogout}
              className="p-2 text-slate-400 hover:text-rose-500 transition-colors"
              title="Cerrar sesión"
            >
              <LogOut size={20} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        <AnimatePresence mode="wait">
          {state.role === 'parent' ? (
            <motion.div
              key="parent-zone"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="space-y-8"
            >
              {/* Gestión de Hijos */}
              <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-slate-800">Gestionar Hijos</h2>
                    <p className="text-sm text-slate-500">Crea perfiles para cada niño de la casa.</p>
                  </div>
                  <Users className="text-indigo-200" size={32} />
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                  <div className="md:col-span-3 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] font-black uppercase text-slate-400 mb-1 block">Nombre del Niño</label>
                        <input 
                          type="text"
                          value={newChild.name}
                          onChange={(e) => setNewChild(prev => ({ ...prev, name: e.target.value }))}
                          placeholder="Ej: Sofía"
                          className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black uppercase text-slate-400 mb-1 block">Fecha de Nacimiento</label>
                        <input 
                          type="date"
                          value={newChild.birthDate}
                          onChange={(e) => setNewChild(prev => ({ ...prev, birthDate: e.target.value }))}
                          className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block">Avatar</label>
                      <div className="flex flex-wrap gap-2">
                        {AVATARS.map(avatar => (
                          <button
                            key={avatar}
                            onClick={() => setNewChild(prev => ({ ...prev, avatar }))}
                            className={`w-10 h-10 flex items-center justify-center rounded-xl transition-all text-xl ${
                              newChild.avatar === avatar 
                                ? 'bg-indigo-600 shadow-md scale-110' 
                                : 'bg-slate-50 hover:bg-slate-100 grayscale hover:grayscale-0'
                            }`}
                          >
                            {avatar}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block">Color de Perfil</label>
                      <div className="flex flex-wrap gap-2">
                        {CHILD_COLORS.map(color => (
                          <button
                            key={color.name}
                            onClick={() => setNewChild(prev => ({ ...prev, color: color.value }))}
                            className={`w-10 h-10 rounded-xl transition-all border-2 ${color.value} ${
                              newChild.color === color.value 
                                ? 'border-slate-800 scale-110 shadow-md ring-2 ring-white ring-inset' 
                                : 'border-transparent opacity-60 hover:opacity-100'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-end">
                    <button 
                      onClick={addChild}
                      className="w-full h-[52px] bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-lg shadow-indigo-100 transition-all flex items-center justify-center gap-2"
                    >
                      <Plus size={20} />
                      Añadir Perfil
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {state.children.map(child => {
                    const childColor = CHILD_COLORS.find(c => c.value === child.color) || CHILD_COLORS[0];
                    return (
                      <div key={child.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <span className="text-3xl grayscale-[0.2]">{child.avatar}</span>
                            <div>
                              <h4 className="font-bold text-slate-800">{child.name}</h4>
                              <p className="text-xs text-slate-500">{calculateAge(child.birthDate)} años</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className={`w-3 h-3 rounded-full ${child.color}`} />
                            <button onClick={() => removeChild(child.id)} className="text-slate-300 hover:text-rose-500 transition-colors">
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>
                        
                        <div className="space-y-2">
                          <div className="flex justify-between items-center text-[10px] font-black uppercase text-slate-400">
                            <span>Progreso Reward</span>
                            <span className={childColor.text}>{Math.floor((child.currentPoints / child.targetPoints) * 100)}%</span>
                          </div>
                          <ProgressBar current={child.currentPoints} total={child.targetPoints} color={childColor.value} />
                        </div>

                        <details className="group">
                          <summary className="text-[10px] font-black uppercase text-slate-400 cursor-pointer hover:text-indigo-600 transition-colors flex items-center justify-between list-none">
                            <span>Ver Estadísticas de Evolución</span>
                            <BarChart3 size={12} className="group-open:rotate-180 transition-transform" />
                          </summary>
                          <div className="mt-3">
                             <StatsView child={child} />
                          </div>
                        </details>

                        <div className="flex gap-2">
                          <input 
                            type="text"
                            value={child.rewardName}
                            onChange={(e) => updateChild(child.id, { rewardName: e.target.value })}
                            className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg outline-none font-medium"
                            placeholder="Meta..."
                          />
                          <input 
                            type="number"
                            value={child.targetPoints}
                            onChange={(e) => updateChild(child.id, { targetPoints: parseInt(e.target.value) || 0 })}
                            className="w-16 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg outline-none text-center font-bold"
                          />
                        </div>
                        {child.currentPoints >= child.targetPoints && (
                          <button 
                            onClick={() => resetChildPoints(child.id)}
                            className={`mt-1 w-full py-2 bg-emerald-100 text-emerald-700 rounded-lg text-[10px] font-black uppercase tracking-wider hover:bg-emerald-200 transition-colors`}
                          >
                            Canjear Reward y Reset
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {state.children.length === 0 && (
                    <div className="col-span-full py-10 text-center text-slate-400 italic bg-white border border-dashed border-slate-300 rounded-2xl">
                      No hay perfiles creados. ¡Añade al primer niño arriba!
                    </div>
                  )}
                </div>
              </section>

              {/* Gestión de Tareas */}
              <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-slate-800">Gestionar Tareas</h2>
                    <p className="text-sm text-slate-500">Configura objetivos y tareas diarias.</p>
                  </div>
                  <Calendar className="text-indigo-200" size={32} />
                </div>

                <div className="space-y-6 mb-8">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="flex-1 space-y-1">
                      <label className="text-[10px] font-black uppercase text-slate-400 mb-1 block">Nombre de la Tarea</label>
                      <input 
                        type="text"
                        placeholder="Ej: Cepillarse dientes"
                        value={newTask.title}
                        onKeyDown={(e) => e.key === 'Enter' && newTask.title?.trim() && addTask()}
                        onChange={(e) => setNewTask(prev => ({ ...prev, title: e.target.value }))}
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-medium"
                      />
                      {!newTask.title?.trim() && (
                        <p className="text-[10px] text-rose-500 font-bold px-2 italic">Escribe un nombre para guardar</p>
                      )}
                    </div>
                    <div className="flex gap-2 items-end pb-1">
                      <div className="space-y-1">
                        <label className="text-[10px] font-black uppercase text-slate-400 mb-1 block">Puntos</label>
                        <input 
                          type="number"
                          value={newTask.points}
                          onChange={(e) => setNewTask(prev => ({ ...prev, points: parseInt(e.target.value) || 0 }))}
                          className="w-20 px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-center font-bold outline-none"
                        />
                      </div>
                      <button 
                        onClick={() => addTask()}
                        disabled={!newTask.title?.trim()}
                        className={`px-6 py-3 h-[48px] rounded-xl font-bold transition-all shadow-lg ${
                          newTask.title?.trim() 
                            ? 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-indigo-100 scale-105' 
                            : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        Añadir
                      </button>
                    </div>
                  </div>

                  <div className="py-4 border-y border-slate-100">
                    <label className="text-[10px] font-black uppercase text-slate-400 mb-3 block italic">Añadir rápidamente (clic para cargar, pulsa el "+" para añadir directo):</label>
                    <div className="flex flex-wrap gap-2">
                      {SUGGESTED_TASKS.map((sug, i) => (
                        <div key={i} className="flex items-center">
                          <button
                            onClick={() => {
                              setNewTask({
                                ...sug,
                                assignedTo: newTask.assignedTo || [],
                                activeDays: newTask.activeDays || []
                              });
                              setToast({ message: `Plantilla "${sug.title}" cargada`, type: 'success' });
                            }}
                            className="px-3 py-2 bg-white border border-slate-200 border-r-0 rounded-l-xl text-xs font-bold hover:border-indigo-400 hover:text-indigo-600 transition-all flex items-center gap-2 group"
                          >
                            <span className="group-hover:scale-125 transition-transform">{sug.icon}</span>
                            <span>{sug.title}</span>
                            <span className="text-slate-300 font-medium">+{sug.points}</span>
                          </button>
                          <button 
                            onClick={() => addTask(sug)}
                            className="px-2 py-2 bg-slate-50 border border-slate-200 border-l-0 rounded-r-xl hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-600 transition-all"
                            title="Añadir directamente con valores por defecto"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block">Asignar a Niños (Vacio = Todos)</label>
                      <div className="flex flex-wrap gap-2">
                        {state.children.map(child => {
                          const isAssigned = newTask.assignedTo?.includes(child.id);
                          return (
                            <button
                              key={child.id}
                              onClick={() => {
                                const current = newTask.assignedTo || [];
                                const next = isAssigned ? current.filter(id => id !== child.id) : [...current, child.id];
                                setNewTask(prev => ({ ...prev, assignedTo: next }));
                              }}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                                isAssigned ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-500'
                              }`}
                            >
                              {child.avatar} {child.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block">Días Activos (Vacio = Todos)</label>
                      <div className="flex flex-wrap gap-1">
                        {DAY_SHORT.map((day, idx) => {
                          const isActive = newTask.activeDays?.includes(idx);
                          return (
                            <button
                              key={idx}
                              onClick={() => {
                                const current = newTask.activeDays || [];
                                const next = isActive ? current.filter(d => d !== idx) : [...current, idx];
                                setNewTask(prev => ({ ...prev, activeDays: next }));
                              }}
                              className={`w-8 h-8 rounded-lg text-[10px] font-black border transition-all ${
                                isActive ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-500'
                              }`}
                            >
                              {day}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block">Selecciona un Icono</label>
                    <div className="flex flex-wrap gap-2">
                      {TASK_EMOJIS.map(emoji => (
                        <button
                          key={emoji}
                          onClick={() => setNewTask(prev => ({ ...prev, icon: emoji }))}
                          className={`w-10 h-10 flex items-center justify-center rounded-xl transition-all ${
                            newTask.icon === emoji 
                              ? 'bg-indigo-600 text-white scale-110 shadow-md' 
                              : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between mb-4 px-1">
                  <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Lista de Tareas ({state.tasks.length})</h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {state.tasks.map(task => (
                    <div key={task.id} className="p-4 bg-white border border-slate-100 rounded-xl flex items-center justify-between hover:border-slate-200 transition-colors group">
                      <div className="flex items-center gap-3">
                        <span className="text-2xl">{task.icon}</span>
                        <div>
                          <p className="font-bold text-slate-700 leading-tight">{task.title}</p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[10px] font-black text-indigo-500 uppercase">{task.points} Puntos</span>
                            {(task.assignedTo?.length || 0) > 0 && (
                              <span className="text-[10px] text-slate-400 font-medium">• {task.assignedTo?.length} niñ{task.assignedTo?.length === 1 ? 'o' : 'os'}</span>
                            )}
                            {(task.activeDays?.length || 0) > 0 && (
                              <span className="text-[10px] text-slate-400 font-medium">• {task.activeDays?.length} d{task.activeDays?.length === 1 ? 'ía' : 'ías'}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <button onClick={() => removeTask(task.id)} className="opacity-0 group-hover:opacity-100 p-2 text-slate-300 hover:text-rose-500 transition-all">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                  {state.tasks.length === 0 && (
                    <div className="col-span-full py-8 text-center text-slate-400 italic bg-white border-2 border-dashed border-slate-100 rounded-2xl">
                      No hay tareas creadas. ¡Añade la primera arriba!
                    </div>
                  )}
                </div>
              </section>
            </motion.div>
          ) : (
            <motion.div
              key="child-zone"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="space-y-8"
            >
              {/* Selector de Niño */}
              <section className="flex flex-col gap-4 overflow-x-auto pb-2 scrollbar-hide">
                <div className="flex items-center gap-2 px-1">
                  <Star className="text-amber-400 fill-amber-400" size={18} />
                  <h3 className="text-sm font-black uppercase text-slate-400 tracking-wider">¿Quién eres tú?</h3>
                </div>
                <div className="flex gap-4">
                  {state.children.map(child => {
                    const childColor = CHILD_COLORS.find(c => c.value === child.color) || CHILD_COLORS[0];
                    return (
                      <button
                        key={child.id}
                        onClick={() => setState(prev => ({ ...prev, selectedChildId: child.id }))}
                        className={`shrink-0 flex flex-col items-center p-4 rounded-2xl min-w-[100px] transition-all border-2 ${
                          state.selectedChildId === child.id 
                            ? `${child.color} ${childColor.border} scale-105 shadow-md text-white` 
                            : 'bg-white border-transparent grayscale hover:grayscale-0'
                        }`}
                      >
                        <span className="text-4xl mb-2">{child.avatar}</span>
                        <span className={`font-black text-sm ${state.selectedChildId === child.id ? 'text-white' : 'text-slate-500'}`}>
                          {child.name}
                        </span>
                      </button>
                    );
                  })}
                  {state.children.length === 0 && (
                    <div className="py-8 px-6 bg-amber-50 border border-amber-100 rounded-2xl text-amber-900 text-sm font-bold flex items-center gap-3">
                      <UserIcon size={18} className="text-amber-500" />
                      Pídele a un adulto que cree tu perfil en la "Vista Padre".
                    </div>
                  )}
                </div>
              </section>

              {/* Day Selector */}
              <section className="flex flex-col gap-4">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => updateSetting('selectedDate', getTodayKey())}
                      className="flex items-center gap-2 hover:bg-slate-100 px-2 py-1 rounded-lg transition-colors group"
                    >
                      <Calendar className="text-indigo-400 group-hover:text-indigo-600" size={18} />
                      <h3 className="text-sm font-black uppercase text-slate-400 group-hover:text-slate-600 tracking-wider">Día de la semana</h3>
                    </button>
                    {state.selectedDate !== getTodayKey() && (
                      <button 
                        onClick={() => updateSetting('selectedDate', getTodayKey())}
                        className="text-[10px] bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded-full font-black animate-pulse"
                      >
                        HOY
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input 
                      type="date"
                      value={state.selectedDate}
                      onChange={(e) => updateSetting('selectedDate', e.target.value)}
                      className="text-[10px] font-black uppercase text-slate-500 bg-white border border-slate-200 rounded-lg px-2 py-1 focus:ring-1 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                </div>
                <div className="flex justify-between gap-1 sm:gap-4 bg-white p-2 rounded-2xl border border-slate-200 overflow-x-auto scrollbar-hide">
                  {weekDates.map((date) => {
                    const key = getDateKey(date);
                    const isSelected = state.selectedDate === key;
                    const isToday = getTodayKey() === key;
                    const childColor = CHILD_COLORS.find(c => c.value === (selectedChild?.color)) || CHILD_COLORS[0];
                    
                    return (
                      <button
                        key={key}
                        onClick={() => updateSetting('selectedDate', key)}
                        className={`flex-1 min-w-[50px] flex flex-col items-center py-2 rounded-xl transition-all ${
                          isSelected 
                            ? `${childColor.value} text-white shadow-lg` 
                            : 'hover:bg-slate-50 text-slate-400'
                        }`}
                      >
                        <span className="text-[10px] font-black uppercase mb-1">{DAY_SHORT[date.getDay()]}</span>
                        <span className="text-sm font-bold">{date.getDate()}</span>
                        {isToday && !isSelected && <div className={`w-1.5 h-1.5 ${childColor.text.replace('text-', 'bg-')} rounded-full mt-1`} />}
                      </button>
                    );
                  })}
                </div>
              </section>

              {selectedChild && (
                <>
                  {/* Tarjeta de Progreso Personal */}
                  <motion.section 
                    initial={{ scale: 0.95, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="bg-white p-6 sm:p-8 rounded-3xl shadow-xl border border-slate-100 relative overflow-hidden"
                  >
                    {(() => {
                      const childColor = CHILD_COLORS.find(c => c.value === selectedChild.color) || CHILD_COLORS[0];
                      return (
                        <>
                          <div className={`absolute top-0 right-0 w-32 h-32 ${childColor.light} rounded-full -mr-16 -mt-16 -z-10`} />
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 mb-6">
                            <div>
                              <div className="flex items-center gap-3 mb-1">
                                <span className="text-4xl">{selectedChild.avatar}</span>
                                <h2 className="text-3xl font-black text-slate-800">¡Hola, {selectedChild.name}!</h2>
                              </div>
                              <p className="text-slate-500 font-medium">Estás trabajando por: <span className={`font-bold ${childColor.text}`}>{selectedChild.rewardName}</span></p>
                            </div>
                            <div className="text-center sm:text-right">
                              <span className="text-[10px] font-black uppercase text-slate-400 block mb-1">Puntos Totales</span>
                              <div className={`text-5xl font-black ${childColor.text} tabular-nums`}>
                                {selectedChild.currentPoints}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-3">
                            <div className="flex justify-between text-xs font-black uppercase text-slate-500">
                              <span>Puntos para el premio</span>
                              <span>{selectedChild.targetPoints} necesarios</span>
                            </div>
                            <ProgressBar 
                              current={selectedChild.currentPoints} 
                              total={selectedChild.targetPoints} 
                              color={childColor.value} 
                              height="h-10"
                            />
                          </div>
                        </>
                      );
                    })()}
                  </motion.section>

                  {/* Tabs Selector */}
                  <div className="flex p-1 bg-slate-200 rounded-2xl w-full sm:w-max">
                     <button
                        onClick={() => setChildTab('tasks')}
                        className={`flex-1 sm:flex-none px-6 py-3 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
                          childTab === 'tasks' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                        }`}
                     >
                        <Trophy size={18} />
                        Tareas
                     </button>
                     <button
                        onClick={() => setChildTab('stats')}
                        className={`flex-1 sm:flex-none px-6 py-3 rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
                          childTab === 'stats' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                        }`}
                     >
                        <BarChart3 size={18} />
                        Evolución
                     </button>
                  </div>

                  <AnimatePresence mode="wait">
                    {childTab === 'tasks' ? (
                      <motion.div
                        key="tasks-tab"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="space-y-8"
                      >
                        {/* Grid de Tareas */}
                        <section>
                          <div className="flex items-center gap-2 mb-6">
                            <Trophy className="text-amber-400" size={20} />
                            <h3 className="text-xl font-black text-slate-800 italic uppercase tracking-tight">
                              {state.selectedDate === getTodayKey() ? 'Tareas de Hoy' : `Tareas para el ${DAYS_ES[new Date(state.selectedDate + 'T12:00:00').getDay()]}`}
                            </h3>
                          </div>
                          
                          {(() => {
                            const filteredTasks = state.tasks.filter(task => {
                              const assigned = task.assignedTo || [];
                              const isAssignedToChild = assigned.length === 0 || assigned.includes(selectedChild.id);
                              const selectedDay = new Date(state.selectedDate + 'T12:00:00').getDay();
                              const days = task.activeDays || [];
                              const isDayActive = days.length === 0 || days.includes(selectedDay);
                              return isAssignedToChild && isDayActive;
                            });

                            if (filteredTasks.length === 0) {
                              return (
                                <div className="py-12 bg-white border border-dashed border-slate-200 rounded-[2.5rem] text-center">
                                  <Star className="mx-auto text-slate-200 mb-2" size={32} />
                                  <p className="text-slate-400 font-bold italic">¡No hay tareas asignadas para hoy!</p>
                                </div>
                              );
                            }

                            return (
                              <div className="bento-grid">
                                {filteredTasks.map(task => {
                                  const isCompleted = selectedChild.completions?.[`${state.selectedDate}_${task.id}`];
                                  const childColor = CHILD_COLORS.find(c => c.value === selectedChild.color) || CHILD_COLORS[0];
                                  
                                  return (
                                    <motion.button
                                      key={task.id}
                                      disabled={isCompleted}
                                      whileHover={isCompleted ? {} : { scale: 1.05, y: -5 }}
                                      whileTap={isCompleted ? {} : { scale: 0.95 }}
                                      onClick={() => completeTask(task)}
                                      className={`p-6 rounded-[2.5rem] shadow-md border flex flex-col items-center justify-center gap-4 group transition-all h-full ${
                                        isCompleted 
                                          ? 'bg-emerald-50 border-emerald-200 opacity-80 cursor-default' 
                                          : 'bg-white border-slate-100 hover:shadow-2xl'
                                      }`}
                                      style={{ 
                                        boxShadow: !isCompleted ? `0 10px 30px -10px ${childColor.value.includes('indigo') ? 'rgba(79, 70, 229, 0.1)' : 'rgba(0,0,0,0.05)'}` : 'none'
                                      }}
                                    >
                                      <div className={`w-20 h-20 rounded-full flex items-center justify-center text-4xl transition-colors ${
                                        isCompleted ? 'bg-emerald-100' : `${childColor.light} group-hover:bg-opacity-80`
                                      }`}>
                                        {isCompleted ? '✅' : task.icon}
                                      </div>
                                      <div className="text-center">
                                        <p className={`font-black text-lg mb-1 leading-tight ${isCompleted ? 'text-emerald-700' : 'text-slate-800'}`}>
                                          {task.title}
                                        </p>
                                        {isCompleted ? (
                                          <span className="text-[10px] font-black uppercase text-emerald-600">¡Conseguido!</span>
                                        ) : (
                                          <div className={`inline-flex items-center gap-1 px-4 py-1.5 ${childColor.value} text-white rounded-full text-xs font-black uppercase shadow-lg`}>
                                            +{task.points} PUNTOS
                                          </div>
                                        )}
                                      </div>
                                    </motion.button>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </section>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="stats-tab"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="bg-white p-8 rounded-[2.5rem] shadow-xl border border-slate-100"
                      >
                        <div className="flex items-center gap-3 mb-8">
                          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-white ${CHILD_COLORS.find(c => c.value === selectedChild.color)?.value || 'bg-indigo-600'}`}>
                            <BarChart3 />
                          </div>
                          <div>
                            <h3 className="text-2xl font-black text-slate-800">Tu Evolución</h3>
                            <p className="text-sm text-slate-500 font-medium">Mira cuánto has crecido esta semana</p>
                          </div>
                        </div>
                        <StatsView child={selectedChild} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Footer hint */}
      <footer className="fixed bottom-0 left-0 right-0 p-4 pointer-events-none">
        <div className="max-w-4xl mx-auto flex justify-center">
          <div className="bg-white/80 backdrop-blur-md px-6 py-2 rounded-full border border-slate-200 shadow-xl pointer-events-auto">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
              FamilyPoints v3.0 <span className="h-1 w-1 bg-slate-300 rounded-full" /> {state.children.length} Niños Registrados
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
