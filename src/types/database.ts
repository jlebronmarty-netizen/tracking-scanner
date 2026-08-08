export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: { id: string; display_name: string | null; created_at: string; updated_at: string };
        Insert: { id: string; display_name?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; display_name?: string | null; created_at?: string; updated_at?: string };
        Relationships: [];
      };
      receiving_sessions: {
        Row: {
          id: string;
          user_id: string;
          session_number: string;
          status: Database["public"]["Enums"]["receiving_session_status"];
          source_type: Database["public"]["Enums"]["source_type"];
          original_filename: string | null;
          expected_count: number;
          matched_count: number;
          missing_count: number;
          unexpected_count: number;
          duplicate_count: number;
          started_at: string;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          session_number?: string;
          status?: Database["public"]["Enums"]["receiving_session_status"];
          source_type?: Database["public"]["Enums"]["source_type"];
          original_filename?: string | null;
          expected_count?: number;
          matched_count?: number;
          missing_count?: number;
          unexpected_count?: number;
          duplicate_count?: number;
          started_at?: string;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["receiving_sessions"]["Insert"]>;
        Relationships: [];
      };
      expected_tracking_numbers: {
        Row: {
          id: string;
          session_id: string;
          tracking_number_raw: string;
          tracking_number_normalized: string;
          carrier: string | null;
          extraction_method: string;
          extraction_confidence: number | null;
          review_status: Database["public"]["Enums"]["review_status"];
          sequence_number: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          tracking_number_raw: string;
          tracking_number_normalized: string;
          carrier?: string | null;
          extraction_method: string;
          extraction_confidence?: number | null;
          review_status?: Database["public"]["Enums"]["review_status"];
          sequence_number?: number | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["expected_tracking_numbers"]["Insert"]>;
        Relationships: [];
      };
      physical_scans: {
        Row: {
          id: string;
          session_id: string;
          tracking_number_raw: string;
          tracking_number_normalized: string;
          scan_method: Database["public"]["Enums"]["scan_method"];
          barcode_format: string | null;
          match_status: Database["public"]["Enums"]["match_status"];
          expected_tracking_id: string | null;
          scanned_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          tracking_number_raw: string;
          tracking_number_normalized: string;
          scan_method: Database["public"]["Enums"]["scan_method"];
          barcode_format?: string | null;
          match_status: Database["public"]["Enums"]["match_status"];
          expected_tracking_id?: string | null;
          scanned_at?: string;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["physical_scans"]["Insert"]>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      process_physical_scan: {
        Args: {
          target_session_id: string;
          raw_value: string;
          normalized_value: string;
          method: Database["public"]["Enums"]["scan_method"];
          barcode?: string | null;
        };
        Returns: Database["public"]["Tables"]["physical_scans"]["Row"];
      };
      complete_receiving_session: {
        Args: { target_session_id: string };
        Returns: Database["public"]["Tables"]["receiving_sessions"]["Row"];
      };
      refresh_session_counts: {
        Args: { target_session_id: string };
        Returns: null;
      };
      search_tracking_occurrences: {
        Args: { normalized_query: string };
        Returns: {
          session_id: string;
          session_number: string;
          session_status: Database["public"]["Enums"]["receiving_session_status"];
          expected: boolean;
          physically_scanned: boolean;
          match_status: Database["public"]["Enums"]["match_status"] | null;
          scanned_at: string | null;
        }[];
      };
    };
    Enums: {
      receiving_session_status: "DRAFT" | "READY" | "SCANNING" | "COMPLETED" | "CANCELLED";
      source_type: "PHOTO" | "IMAGE" | "PDF" | "TEXT_PASTE" | "MANUAL";
      review_status: "PENDING" | "CONFIRMED" | "DELETED";
      scan_method: "CAMERA" | "BLUETOOTH_SCANNER" | "MANUAL";
      match_status: "MATCHED" | "UNEXPECTED" | "DUPLICATE" | "INVALID";
    };
    CompositeTypes: Record<string, never>;
  };
};

export type ReceivingSession = Database["public"]["Tables"]["receiving_sessions"]["Row"];
export type ExpectedTracking = Database["public"]["Tables"]["expected_tracking_numbers"]["Row"];
export type PhysicalScan = Database["public"]["Tables"]["physical_scans"]["Row"];
export type ScanMethod = Database["public"]["Enums"]["scan_method"];
export type MatchStatus = Database["public"]["Enums"]["match_status"];
