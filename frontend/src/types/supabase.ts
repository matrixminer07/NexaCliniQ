export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type AppRole = 'viewer' | 'researcher' | 'admin'

export type TherapeuticAreaValue =
  | 'oncology'
  | 'cns'
  | 'rare'
  | 'cardiology'
  | 'infectious'
  | 'metabolic'

export type WorkspaceRecordStatus = 'active' | 'archived'
export type VerdictValue = 'PASS' | 'CAUTION' | 'FAIL'
export type VerificationStatus =
  | 'unverified'
  | 'verified'
  | 'failed_verification'
  | 'legacy_unverified'

export type ReportType =
  | 'executive_pdf'
  | 'market_csv'
  | 'risk_csv'
  | 'financial_csv'
  | 'chart_png'
  | 'transparency_json'

export type ReportMimeType =
  | 'application/pdf'
  | 'text/csv'
  | 'image/png'
  | 'application/json'

export type AuditHttpMethod =
  | 'GET'
  | 'HEAD'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'RPC'

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          display_name: string
          organization: string | null
          job_title: string | null
          avatar_path: string | null
          preferences: Json
          created_at: string
          updated_at: string
          archived_at: string | null
          schema_version: number
        }
        Insert: {
          id: string
          display_name: string
          organization?: string | null
          job_title?: string | null
          avatar_path?: string | null
          preferences?: Json
          created_at?: string
          updated_at?: string
          archived_at?: string | null
          schema_version?: number
        }
        Update: {
          display_name?: string
          organization?: string | null
          job_title?: string | null
          avatar_path?: string | null
          preferences?: Json
          archived_at?: string | null
        }
        Relationships: []
      }
      projects: {
        Row: {
          id: string
          owner_id: string
          name: string
          description: string
          therapeutic_area: TherapeuticAreaValue | null
          status: WorkspaceRecordStatus
          idempotency_key: string | null
          created_at: string
          updated_at: string
          archived_at: string | null
          archived_by: string | null
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          name: string
          description?: string
          therapeutic_area?: TherapeuticAreaValue | null
          status?: WorkspaceRecordStatus
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          archived_at?: string | null
          archived_by?: string | null
          schema_version?: number
        }
        Update: {
          name?: string
          description?: string
          therapeutic_area?: TherapeuticAreaValue | null
          status?: WorkspaceRecordStatus
          archived_at?: string | null
          archived_by?: string | null
        }
        Relationships: []
      }
      scenarios: {
        Row: {
          id: string
          owner_id: string
          project_id: string
          name: string
          description: string
          status: WorkspaceRecordStatus
          current_revision_num: number
          idempotency_key: string | null
          created_at: string
          updated_at: string
          archived_at: string | null
          archived_by: string | null
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id: string
          name: string
          description?: string
          status?: WorkspaceRecordStatus
          current_revision_num?: number
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          archived_at?: string | null
          archived_by?: string | null
          schema_version?: number
        }
        Update: {
          name?: string
          description?: string
          status?: WorkspaceRecordStatus
          current_revision_num?: number
          archived_at?: string | null
          archived_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'fk_scenarios_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      scenario_revisions: {
        Row: {
          id: string
          scenario_id: string
          owner_id: string
          revision_number: number
          inputs: Json
          outputs: Json | null
          change_summary: string
          created_by: string
          idempotency_key: string | null
          created_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          scenario_id: string
          owner_id: string
          revision_number: number
          inputs: Json
          outputs?: Json | null
          change_summary?: string
          created_by: string
          idempotency_key?: string | null
          created_at?: string
          schema_version?: number
        }
        Update: never
        Relationships: [
          {
            foreignKeyName: 'fk_scenario_revisions_scenario_owner'
            columns: ['scenario_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenarios'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      run_history: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          scenario_id: string | null
          scenario_revision_id: string | null
          compound_name: string
          therapeutic_area: TherapeuticAreaValue | null
          input_params: Json
          toxicity: number | null
          bioavailability: number | null
          solubility: number | null
          binding: number | null
          molecular_weight: number | null
          probability: number | null
          verdict: VerdictValue | null
          confidence_interval: Json | null
          shap_breakdown: Json | null
          phase_probabilities: Json | null
          admet: Json | null
          warnings: Json
          model_name: string | null
          model_version: string | null
          verification_status: VerificationStatus
          verified_by: string | null
          verified_at: string | null
          status: WorkspaceRecordStatus
          idempotency_key: string | null
          created_at: string
          updated_at: string
          archived_at: string | null
          archived_by: string | null
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          scenario_id?: string | null
          scenario_revision_id?: string | null
          compound_name: string
          therapeutic_area?: TherapeuticAreaValue | null
          input_params: Json
          toxicity?: number | null
          bioavailability?: number | null
          solubility?: number | null
          binding?: number | null
          molecular_weight?: number | null
          probability?: number | null
          verdict?: VerdictValue | null
          confidence_interval?: Json | null
          shap_breakdown?: Json | null
          phase_probabilities?: Json | null
          admet?: Json | null
          warnings?: Json
          model_name?: string | null
          model_version?: string | null
          verification_status?: VerificationStatus
          verified_by?: string | null
          verified_at?: string | null
          status?: WorkspaceRecordStatus
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          archived_at?: string | null
          archived_by?: string | null
          schema_version?: number
        }
        Update: {
          compound_name?: string
          therapeutic_area?: TherapeuticAreaValue | null
          warnings?: Json
          status?: WorkspaceRecordStatus
          archived_at?: string | null
          archived_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'fk_run_history_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_run_history_scenario_owner'
            columns: ['scenario_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenarios'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_run_history_revision_owner'
            columns: ['scenario_revision_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenario_revisions'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      notes: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          scenario_id: string | null
          run_history_id: string | null
          body: string
          created_at: string
          updated_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          scenario_id?: string | null
          run_history_id?: string | null
          body: string
          created_at?: string
          updated_at?: string
          schema_version?: number
        }
        Update: {
          body?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fk_notes_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_notes_scenario_owner'
            columns: ['scenario_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenarios'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_notes_run_history_owner'
            columns: ['run_history_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'run_history'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      tags: {
        Row: {
          id: string
          owner_id: string
          name: string
          color: string | null
          created_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          name: string
          color?: string | null
          created_at?: string
          schema_version?: number
        }
        Update: {
          name?: string
          color?: string | null
        }
        Relationships: []
      }
      scenario_tags: {
        Row: {
          scenario_id: string
          tag_id: string
          owner_id: string
          created_at: string
          schema_version: number
        }
        Insert: {
          scenario_id: string
          tag_id: string
          owner_id: string
          created_at?: string
          schema_version?: number
        }
        Update: never
        Relationships: [
          {
            foreignKeyName: 'fk_scenario_tags_scenario_owner'
            columns: ['scenario_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenarios'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_scenario_tags_tag_owner'
            columns: ['tag_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'tags'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      run_history_tags: {
        Row: {
          run_history_id: string
          tag_id: string
          owner_id: string
          created_at: string
          schema_version: number
        }
        Insert: {
          run_history_id: string
          tag_id: string
          owner_id: string
          created_at?: string
          schema_version?: number
        }
        Update: never
        Relationships: [
          {
            foreignKeyName: 'fk_run_history_tags_run_owner'
            columns: ['run_history_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'run_history'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_run_history_tags_tag_owner'
            columns: ['tag_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'tags'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      report_metadata: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          scenario_id: string | null
          run_history_id: string | null
          title: string
          report_type: ReportType
          storage_bucket: 'reports'
          storage_path: string
          mime_type: ReportMimeType
          byte_size: number
          sha256_checksum: string | null
          status: WorkspaceRecordStatus
          idempotency_key: string | null
          created_at: string
          updated_at: string
          archived_at: string | null
          archived_by: string | null
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          scenario_id?: string | null
          run_history_id?: string | null
          title: string
          report_type: ReportType
          storage_bucket?: 'reports'
          storage_path: string
          mime_type: ReportMimeType
          byte_size: number
          sha256_checksum?: string | null
          status?: WorkspaceRecordStatus
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          archived_at?: string | null
          archived_by?: string | null
          schema_version?: number
        }
        Update: {
          title?: string
          status?: WorkspaceRecordStatus
          archived_at?: string | null
          archived_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'fk_report_metadata_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_report_metadata_scenario_owner'
            columns: ['scenario_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'scenarios'
            referencedColumns: ['id', 'owner_id']
          },
          {
            foreignKeyName: 'fk_report_metadata_run_owner'
            columns: ['run_history_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'run_history'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      audit_events: {
        Row: {
          id: string
          actor_id: string | null
          owner_id: string | null
          event_type: string
          entity_table: string
          entity_id: string | null
          http_method: AuditHttpMethod | null
          request_path: string | null
          http_status: number | null
          request_id: string | null
          idempotency_key: string | null
          metadata: Json
          created_at: string
          schema_version: number
        }
        Insert: never
        Update: never
        Relationships: []
      }
      risk_register_items: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          title: string
          category: 'Data' | 'Regulatory' | 'Execution' | 'Financial' | 'Partnership' | 'Clinical'
          severity: 'high' | 'medium' | 'low'
          probability: number
          impact: number
          score: number
          status: 'Open' | 'Mitigating' | 'Monitored' | 'Closed'
          description: string
          mitigation: string
          due_quarter: string
          idempotency_key: string | null
          created_at: string
          updated_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          title: string
          category: 'Data' | 'Regulatory' | 'Execution' | 'Financial' | 'Partnership' | 'Clinical'
          severity: 'high' | 'medium' | 'low'
          probability: number
          impact: number
          status?: 'Open' | 'Mitigating' | 'Monitored' | 'Closed'
          description?: string
          mitigation?: string
          due_quarter?: string
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          schema_version?: number
        }
        Update: {
          project_id?: string | null
          title?: string
          category?: 'Data' | 'Regulatory' | 'Execution' | 'Financial' | 'Partnership' | 'Clinical'
          severity?: 'high' | 'medium' | 'low'
          probability?: number
          impact?: number
          status?: 'Open' | 'Mitigating' | 'Monitored' | 'Closed'
          description?: string
          mitigation?: string
          due_quarter?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fk_risk_register_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      roadmap_milestones: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          phase_name: string
          phase_years: string
          phase_color: string
          budget_musd: number
          year: number
          quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4'
          title: string
          description: string
          kpi: string
          status: 'Planned' | 'In Progress' | 'Completed' | 'Delayed'
          idempotency_key: string | null
          created_at: string
          updated_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          phase_name: string
          phase_years?: string
          phase_color?: string
          budget_musd?: number
          year: number
          quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4'
          title: string
          description?: string
          kpi?: string
          status?: 'Planned' | 'In Progress' | 'Completed' | 'Delayed'
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          schema_version?: number
        }
        Update: {
          project_id?: string | null
          phase_name?: string
          phase_years?: string
          phase_color?: string
          budget_musd?: number
          year?: number
          quarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4'
          title?: string
          description?: string
          kpi?: string
          status?: 'Planned' | 'In Progress' | 'Completed' | 'Delayed'
        }
        Relationships: [
          {
            foreignKeyName: 'fk_roadmap_milestones_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      compound_comparisons: {
        Row: {
          id: string
          owner_id: string
          project_id: string | null
          name: string
          therapeutic_area: TherapeuticAreaValue
          compound_a: Json
          compound_b: Json
          notes: string
          idempotency_key: string | null
          created_at: string
          updated_at: string
          schema_version: number
        }
        Insert: {
          id?: string
          owner_id: string
          project_id?: string | null
          name: string
          therapeutic_area: TherapeuticAreaValue
          compound_a: Json
          compound_b: Json
          notes?: string
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
          schema_version?: number
        }
        Update: {
          project_id?: string | null
          name?: string
          therapeutic_area?: TherapeuticAreaValue
          compound_a?: Json
          compound_b?: Json
          notes?: string
        }
        Relationships: [
          {
            foreignKeyName: 'fk_compound_comparisons_project_owner'
            columns: ['project_id', 'owner_id']
            isOneToOne: false
            referencedRelation: 'projects'
            referencedColumns: ['id', 'owner_id']
          },
        ]
      }
      contact_subscriptions: {
        Row: {
          id: string
          request_type: 'contact' | 'newsletter'
          name: string
          email: string
          company: string
          message: string
          unsubscribe_token: string
          unsubscribed_at: string | null
          email_status: 'not_attempted' | 'skipped_unconfigured' | 'provider_accepted' | 'provider_rejected' | 'failed'
          provider_name: string | null
          provider_message_id: string | null
          created_at: string
          schema_version: number
        }
        Insert: never
        Update: never
        Relationships: []
      }
    }
    Views: {
      project_summary_v: {
        Row: {
          id: string | null
          owner_id: string | null
          name: string | null
          description: string | null
          therapeutic_area: TherapeuticAreaValue | null
          status: WorkspaceRecordStatus | null
          created_at: string | null
          updated_at: string | null
          archived_at: string | null
          schema_version: number | null
          active_scenario_count: number | null
          active_run_count: number | null
          active_report_count: number | null
        }
        Relationships: []
      }
      scenario_latest_revision_v: {
        Row: {
          scenario_id: string | null
          owner_id: string | null
          project_id: string | null
          name: string | null
          description: string | null
          status: WorkspaceRecordStatus | null
          current_revision_num: number | null
          created_at: string | null
          updated_at: string | null
          archived_at: string | null
          latest_revision_id: string | null
          latest_inputs: Json | null
          latest_outputs: Json | null
          latest_change_summary: string | null
          latest_revision_created_at: string | null
        }
        Relationships: []
      }
      run_history_summary_v: {
        Row: {
          owner_id: string | null
          total_runs: number | null
          verified_runs: number | null
          pass_count: number | null
          caution_count: number | null
          fail_count: number | null
          avg_probability: number | null
          latest_run_at: string | null
        }
        Relationships: []
      }
      financial_revision_history_v: {
        Row: {
          revision_id: string | null
          scenario_id: string | null
          project_id: string | null
          project_name: string | null
          owner_id: string | null
          created_by: string | null
          scenario_name: string | null
          scenario_description: string | null
          scenario_status: WorkspaceRecordStatus | null
          current_revision_num: number | null
          revision_number: number | null
          change_summary: string | null
          idempotency_key: string | null
          created_at: string | null
          method: string | null
          method_version: string | null
          currency: string | null
          npv: number | null
          rnpv: number | null
          inputs: Json | null
          outputs: Json | null
        }
        Relationships: []
      }
    }
    Functions: {
      save_scenario_with_revision: {
        Args: {
          p_project_id: string
          p_scenario_id: string | null
          p_name: string
          p_description: string
          p_inputs: Json
          p_outputs?: Json | null
          p_change_summary?: string
          p_idempotency_key?: string | null
        }
        Returns: Array<{
          scenario_id: string
          revision_id: string
          revision_number: number
          replayed: boolean
        }>
      }
      archive_project: {
        Args: {
          p_project_id: string
        }
        Returns: boolean
      }
      assign_user_role: {
        Args: {
          p_target_user_id: string
          p_role: AppRole
          p_granted_by?: string | null
          p_reason?: string | null
        }
        Returns: Array<{
          user_id: string
          role: AppRole
          granted_at: string
        }>
      }
      record_verified_run: {
        Args: {
          p_owner_id: string
          p_project_id: string | null
          p_scenario_id: string | null
          p_compound_name: string
          p_input_params: Json
          p_probability: number
          p_verdict: VerdictValue
          p_model_name: string
          p_model_version: string
          p_verified_by?: string | null
          p_confidence_interval?: Json | null
          p_shap_breakdown?: Json | null
          p_phase_probabilities?: Json | null
          p_admet?: Json | null
          p_warnings?: Json
          p_idempotency_key?: string | null
        }
        Returns: string
      }
      financial_currency_decimals: {
        Args: {
          p_currency: string
        }
        Returns: number
      }
      calculate_npv_simple_annual: {
        Args: {
          p_currency: string
          p_initial_outlay: number
          p_annual_cash_flows: number[]
          p_discount_rate_pct: number
        }
        Returns: Json
      }
      calculate_npv_legacy_ramp: {
        Args: {
          p_currency: string
          p_capex: number
          p_peak_revenue: number
          p_success_probability: number
          p_discount_rate_pct: number
          p_years: number
        }
        Returns: Json
      }
      save_financial_scenario_revision: {
        Args: {
          p_project_id: string
          p_scenario_id: string | null
          p_name: string
          p_description: string
          p_method: string
          p_inputs: Json
          p_change_summary?: string
          p_expected_revision_num?: number | null
          p_idempotency_key?: string | null
        }
        Returns: Array<{
          scenario_id: string
          revision_id: string
          revision_number: number
          owner_id: string
          created_at: string
          inputs: Json
          outputs: Json
          replayed: boolean
        }>
      }
      duplicate_financial_scenario: {
        Args: {
          p_source_scenario_id: string
          p_new_name: string
          p_source_revision_id?: string | null
          p_idempotency_key?: string | null
        }
        Returns: Array<{
          scenario_id: string
          revision_id: string
          revision_number: number
          owner_id: string
          created_at: string
          inputs: Json
          outputs: Json
          replayed: boolean
        }>
      }
      archive_financial_scenario: {
        Args: {
          p_scenario_id: string
        }
        Returns: boolean
      }
      get_my_role: {
        Args: Record<PropertyKey, never>
        Returns: AppRole | null
      }
      log_audit_event: {
        Args: {
          p_actor_id: string | null
          p_owner_id: string | null
          p_event_type: string
          p_entity_table: string
          p_entity_id?: string | null
          p_http_method?: AuditHttpMethod | null
          p_request_path?: string | null
          p_http_status?: number | null
          p_request_id?: string | null
          p_idempotency_key?: string | null
          p_metadata?: Json
        }
        Returns: string
      }
      admin_workspace_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      admin_list_profiles: {
        Args: {
          p_limit?: number
          p_offset?: number
        }
        Returns: Array<{
          id: string
          email: string
          display_name: string
          organization: string | null
          job_title: string | null
          role: AppRole
          created_at: string
          updated_at: string
        }>
      }
    }
    Enums: {
      app_role: AppRole
    }
    CompositeTypes: Record<string, never>
  }
}
