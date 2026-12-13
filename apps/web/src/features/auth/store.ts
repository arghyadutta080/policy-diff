"use client";
import { create } from "zustand";
import type { UserProfile } from "@policydiff/contracts";
export const useAuth = create<{
  user: UserProfile | null;
  setUser: (user: UserProfile | null) => void;
}>((set) => ({ user: null, setUser: (user) => set({ user }) }));
