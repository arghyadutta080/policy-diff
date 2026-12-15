"use client";
import { create } from "zustand";
import type { UserProfile } from "@policydiff/contracts";
export const useAuth = create<{
  user: UserProfile | null;
  epoch: number;
  setUser: (user: UserProfile | null) => void;
}>((set) => ({
  user: null,
  epoch: 0,
  setUser: (user) => set(state => ({ user, epoch: state.epoch + (state.user?.id === user?.id ? 0 : 1) })),
}));
