export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      pmb_members: { Row: {user_id:string; role:"admin"|"operator"; active:boolean}; Insert: never; Update: never; Relationships: [] };
      pmb_packages: { Row: { id:string; tracking_number:string; tracking_key:string; name:string; pmb:string; package_type:string; receipt_date:string; state:"pending"|"dispatched"|"returned"; pickup_person:string|null; id_number:string|null; pickup_datetime:string|null; return_datetime:string|null; legacy_odoo_id:number|null; received_by:string|null; receiving_session_id:string|null; created_at:string }; Insert: never; Update: never; Relationships: [] };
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
          session_mode: Database["public"]["Enums"]["receiving_session_mode"];
          status: Database["public"]["Enums"]["receiving_session_status"];
          manifest_status: Database["public"]["Enums"]["manifest_status"];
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
          session_mode?: Database["public"]["Enums"]["receiving_session_mode"];
          status?: Database["public"]["Enums"]["receiving_session_status"];
          manifest_status?: Database["public"]["Enums"]["manifest_status"];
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
          verification_status: Database["public"]["Enums"]["manifest_verification_status"] | null;
          verification_confidence: Database["public"]["Enums"]["manifest_verification_confidence"] | null;
          verification_method: string | null;
          verification_reason: string | null;
          ocr_observations: Json;
          source_page_name: string | null;
          source_row_number: number | null;
          manually_confirmed_at: string | null;
          manually_confirmed_by: string | null;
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
          verification_status?: Database["public"]["Enums"]["manifest_verification_status"] | null;
          verification_confidence?: Database["public"]["Enums"]["manifest_verification_confidence"] | null;
          verification_method?: string | null;
          verification_reason?: string | null;
          ocr_observations?: Json;
          source_page_name?: string | null;
          source_row_number?: number | null;
          manually_confirmed_at?: string | null;
          manually_confirmed_by?: string | null;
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
          raw_scanner_value: string | null;
          sanitized_scanner_value: string | null;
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
          raw_scanner_value?: string | null;
          sanitized_scanner_value?: string | null;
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
      manifest_import_overrides: {
        Row: {
          id: string;
          session_id: string;
          override_type: Database["public"]["Enums"]["manifest_override_type"];
          page_name: string;
          row_number: number | null;
          prior_ocr_state: string;
          note: string | null;
          operator_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          override_type: Database["public"]["Enums"]["manifest_override_type"];
          page_name: string;
          row_number?: number | null;
          prior_ocr_state: string;
          note?: string | null;
          operator_id: string;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["manifest_import_overrides"]["Insert"]>;
        Relationships: [];
      };
      expected_tracking_corrections: {
        Row: {
          id: string;
          session_id: string;
          expected_tracking_id: string;
          correction_type: Database["public"]["Enums"]["expected_correction_type"];
          corrected_from_raw: string;
          corrected_from_normalized: string;
          corrected_to_raw: string;
          corrected_to_normalized: string;
          physical_scan_id: string | null;
          operator_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          expected_tracking_id: string;
          correction_type?: Database["public"]["Enums"]["expected_correction_type"];
          corrected_from_raw: string;
          corrected_from_normalized: string;
          corrected_to_raw: string;
          corrected_to_normalized: string;
          physical_scan_id?: string | null;
          operator_id: string;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["expected_tracking_corrections"]["Insert"]>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      pmb_import_packages: { Args: { input_rows: Json }; Returns: Json };
      pmb_complete_dispatch: { Args: { package_ids:string[]; recipient:string; recipient_id:string; allow_mixed_pmb:boolean; disposition?: string }; Returns: number };
      pmb_metrics: { Args: Record<string, never>; Returns: Json };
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
      reconcile_session_after_manifest: {
        Args: { target_session_id: string };
        Returns: null;
      };
      confirm_manifest_for_session: {
        Args: { target_session_id: string };
        Returns: Database["public"]["Tables"]["receiving_sessions"]["Row"];
      };
      complete_receiving_without_manifest: {
        Args: {
          target_session_id: string;
          confirmation_text: string;
        };
        Returns: Database["public"]["Tables"]["receiving_sessions"]["Row"];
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
      record_manifest_override: {
        Args: {
          target_session_id: string;
          override_type_value: Database["public"]["Enums"]["manifest_override_type"];
          page_name_value: string;
          row_number_value: number | null;
          prior_ocr_state_value: string;
          note_value?: string | null;
        };
        Returns: Database["public"]["Tables"]["manifest_import_overrides"]["Row"];
      };
      confirm_ocr_correction_and_process_scan: {
        Args: {
          target_session_id: string;
          expected_tracking_id_value: string;
          scan_id_value: string;
          raw_value: string;
          normalized_value: string;
          method: Database["public"]["Enums"]["scan_method"];
          barcode?: string | null;
        };
        Returns: Database["public"]["Tables"]["physical_scans"]["Row"];
      };
      delete_receiving_session: {
        Args: {
          target_session_id: string;
          confirmation_text: string;
        };
        Returns: Database["public"]["Tables"]["receiving_sessions"]["Row"];
      };
      delete_all_test_receiving_sessions: {
        Args: {
          confirmation_text: string;
        };
        Returns: number;
      };
    };
    Enums: {
      receiving_session_mode: "TEST" | "PRODUCTION";
      receiving_session_status: "DRAFT" | "READY" | "SCANNING" | "COMPLETED" | "CANCELLED";
      source_type: "PHOTO" | "IMAGE" | "PDF" | "TEXT_PASTE" | "MANUAL";
      review_status: "PENDING" | "CONFIRMED" | "DELETED";
      scan_method: "CAMERA" | "BLUETOOTH_SCANNER" | "MANUAL";
      match_status: "MATCHED" | "UNEXPECTED" | "DUPLICATE" | "INVALID" | "PENDING_MANIFEST";
      manifest_override_type: "CONTINUE_WITH_UNRESOLVED" | "NO_PHYSICAL_ROW" | "COMPLETE_WITHOUT_MANIFEST";
      expected_correction_type: "OCR_CORRECTION";
      manifest_status: "NOT_UPLOADED" | "IN_REVIEW" | "CONFIRMED" | "CONFIRMED_WITH_WARNINGS" | "COMPLETED_WITHOUT_MANIFEST";
      manifest_verification_status: "VERIFIED" | "REVIEW_REQUIRED" | "MANUALLY_CONFIRMED" | "RECOVERED";
      manifest_verification_confidence: "HIGH" | "MEDIUM" | "REVIEW_REQUIRED";
    };
    CompositeTypes: Record<string, never>;
  };
};

export type ReceivingSession = Database["public"]["Tables"]["receiving_sessions"]["Row"];
export type ReceivingSessionMode = Database["public"]["Enums"]["receiving_session_mode"];
export type ExpectedTracking = Database["public"]["Tables"]["expected_tracking_numbers"]["Row"];
export type PhysicalScan = Database["public"]["Tables"]["physical_scans"]["Row"];
export type ScanMethod = Database["public"]["Enums"]["scan_method"];
export type MatchStatus = Database["public"]["Enums"]["match_status"];
export type ManifestStatus = Database["public"]["Enums"]["manifest_status"];
