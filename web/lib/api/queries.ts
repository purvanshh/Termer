"use client";
// TanStack Query hooks: one per endpoint, keyed so mutations can refresh exactly what they change.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { fetcher } from "@/lib/api/client";
import { Calibration, Challenge, CommandEvent, InjectionAttempt, Override, Role, Session, Settings } from "@/lib/api/types";

export const keys = {
  sessions: ["sessions"] as const,
  session: (id: string) => ["sessions", id] as const,
  events: (id: string) => ["sessions", id, "events"] as const,
  roles: ["roles"] as const,
  role: (id: string) => ["roles", id] as const,
  challenges: ["challenges"] as const,
  challenge: (id: string) => ["challenges", id] as const,
  calibration: ["calibration"] as const,
  injections: ["injections"] as const,
  settings: ["settings"] as const,
};

export const useSessions = () => useQuery({ queryKey: keys.sessions, queryFn: () => fetcher("/sessions", z.array(Session)) });
export const useSession = (id: string) => useQuery({ queryKey: keys.session(id), queryFn: () => fetcher(`/sessions/${id}`, Session) });
export const useEvents = (id: string) => useQuery({ queryKey: keys.events(id), queryFn: () => fetcher(`/sessions/${id}/events`, z.array(CommandEvent)) });
export const useRoles = () => useQuery({ queryKey: keys.roles, queryFn: () => fetcher("/roles", z.array(Role)) });
export const useRole = (id: string) => useQuery({ queryKey: keys.role(id), queryFn: () => fetcher(`/roles/${id}`, Role) });
export const useChallenges = () => useQuery({ queryKey: keys.challenges, queryFn: () => fetcher("/challenges", z.array(Challenge)) });
export const useChallenge = (id: string) => useQuery({ queryKey: keys.challenge(id), queryFn: () => fetcher(`/challenges/${id}`, Challenge) });
export const useCalibration = () => useQuery({ queryKey: keys.calibration, queryFn: () => fetcher("/calibration", Calibration) });
export const useInjections = () => useQuery({ queryKey: keys.injections, queryFn: () => fetcher("/injections", z.array(InjectionAttempt)) });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => fetcher("/settings", Settings) });

export function useOverride(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (o: Override) => fetcher(`/sessions/${id}/override`, Session, { method: "POST", body: o }),
    onSuccess: (s) => { qc.setQueryData(keys.session(id), s); qc.invalidateQueries({ queryKey: keys.sessions }); },
  });
}

export function useFlag(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => fetcher(`/sessions/${id}/flag`, Session, { method: "POST" }),
    onSuccess: (s) => { qc.setQueryData(keys.session(id), s); qc.invalidateQueries({ queryKey: keys.sessions }); },
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (r: Role) => fetcher("/roles", Role, { method: "POST", body: r }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.roles }),
  });
}

export function useChallengeStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: Challenge["status"]) => fetcher(`/challenges/${id}/status`, Challenge, { method: "POST", body: { status } }),
    onSuccess: (c) => { qc.setQueryData(keys.challenge(id), c); qc.invalidateQueries({ queryKey: keys.challenges }); },
  });
}

export function useReviewInjection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher(`/injections/${id}/review`, InjectionAttempt, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.injections }),
  });
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: Partial<Settings>) => fetcher("/settings", Settings, { method: "PUT", body: s }),
    onSuccess: (s) => qc.setQueryData(keys.settings, s),
  });
}
