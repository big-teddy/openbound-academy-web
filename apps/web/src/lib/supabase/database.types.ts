export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      catalog_presentations: {
        Row: {
          learning_object_id: number
          canonical_title_at_review: string
          korean_title: string
          primary_subject_id: number
          academic_stage: string
          normalized_level: string
          catalog_format: string
          lecture_series_context: string
          revision: number
          published_at: string
        }
        Insert: {
          learning_object_id: number
          canonical_title_at_review: string
          korean_title: string
          primary_subject_id: number
          academic_stage: string
          normalized_level: string
          catalog_format: string
          lecture_series_context: string
          revision: number
          published_at?: string
        }
        Update: {
          learning_object_id?: number
          canonical_title_at_review?: string
          korean_title?: string
          primary_subject_id?: number
          academic_stage?: string
          normalized_level?: string
          catalog_format?: string
          lecture_series_context?: string
          revision?: number
          published_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_presentations_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: true
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_presentations_primary_subject_id_fkey"
            columns: ["primary_subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      bookmarks: {
        Row: {
          course_revision_id: number
          created_at: string
          id: number
          label: string | null
          learning_object_id: number
          lecture_id: number
          source_item_id_at_creation: string | null
          target_type: string
          timestamp_seconds: number
          user_id: string
        }
        Insert: {
          course_revision_id: number
          created_at?: string
          id?: never
          label?: string | null
          learning_object_id: number
          lecture_id: number
          source_item_id_at_creation?: string | null
          target_type?: string
          timestamp_seconds: number
          user_id: string
        }
        Update: {
          course_revision_id?: number
          created_at?: string
          id?: never
          label?: string | null
          learning_object_id?: number
          lecture_id?: number
          source_item_id_at_creation?: string | null
          target_type?: string
          timestamp_seconds?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookmarks_course_revision_id_fkey"
            columns: ["course_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookmarks_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookmarks_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_change_events: {
        Row: {
          course_edition_id: number | null
          created_at: string
          dedupe_key: string
          event_type: string
          id: number
          learner_impact: string
          learning_object_id: number
          lecture_id: number | null
          occurred_at: string
          source_published_at: string | null
          status: string
          summary: string
          title: string
          updated_at: string
          verified_at: string
        }
        Insert: {
          course_edition_id?: number | null
          created_at?: string
          dedupe_key: string
          event_type: string
          id?: never
          learner_impact: string
          learning_object_id: number
          lecture_id?: number | null
          occurred_at: string
          source_published_at?: string | null
          status?: string
          summary: string
          title: string
          updated_at?: string
          verified_at: string
        }
        Update: {
          course_edition_id?: number | null
          created_at?: string
          dedupe_key?: string
          event_type?: string
          id?: never
          learner_impact?: string
          learning_object_id?: number
          lecture_id?: number | null
          occurred_at?: string
          source_published_at?: string | null
          status?: string
          summary?: string
          title?: string
          updated_at?: string
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_change_events_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_change_events_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_change_events_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_resources: {
        Row: {
          course_edition_id: number | null
          created_at: string
          id: number
          learning_object_id: number
          lecture_id: number | null
          official_url: string
          resource_type: string
          sort_order: number
          status: string
          title: string
        }
        Insert: {
          course_edition_id?: number | null
          created_at?: string
          id?: never
          learning_object_id: number
          lecture_id?: number | null
          official_url: string
          resource_type: string
          sort_order?: number
          status?: string
          title: string
        }
        Update: {
          course_edition_id?: number | null
          created_at?: string
          id?: never
          learning_object_id?: number
          lecture_id?: number | null
          official_url?: string
          resource_type?: string
          sort_order?: number
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_resources_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_resources_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_resources_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      course_editions: {
        Row: {
          academic_delivery_label: string | null
          academic_level: string
          completeness_status: string
          course_id: number
          created_at: string
          duration_status: string
          edition_label: string
          estimated_duration_seconds: number | null
          id: number
          instructor_summary: string
          language: string
          last_verified_at: string
          lecture_count: number
          official_course_url: string
          published_revision_id: number | null
          recommended: boolean
          slug: string
          status: string
          term: string | null
          updated_at: string
          year: number | null
        }
        Insert: {
          academic_delivery_label?: string | null
          academic_level: string
          completeness_status: string
          course_id: number
          created_at?: string
          duration_status?: string
          edition_label: string
          estimated_duration_seconds?: number | null
          id?: never
          instructor_summary: string
          language?: string
          last_verified_at: string
          lecture_count: number
          official_course_url: string
          published_revision_id?: number | null
          recommended?: boolean
          slug: string
          status?: string
          term?: string | null
          updated_at?: string
          year?: number | null
        }
        Update: {
          academic_delivery_label?: string | null
          academic_level?: string
          completeness_status?: string
          course_id?: number
          created_at?: string
          duration_status?: string
          edition_label?: string
          estimated_duration_seconds?: number | null
          id?: never
          instructor_summary?: string
          language?: string
          last_verified_at?: string
          lecture_count?: number
          official_course_url?: string
          published_revision_id?: number | null
          recommended?: boolean
          slug?: string
          status?: string
          term?: string | null
          updated_at?: string
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "course_editions_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_editions_published_revision_id_fkey"
            columns: ["published_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
        ]
      }
      course_enrollments: {
        Row: {
          activity_version: number
          completed_at: string | null
          course_edition_id: number
          course_revision_id: number
          id: number
          last_activity_at: string
          last_lecture_id: number | null
          started_at: string
          status: string
          user_id: string
        }
        Insert: {
          activity_version?: number
          completed_at?: string | null
          course_edition_id: number
          course_revision_id: number
          id?: never
          last_activity_at?: string
          last_lecture_id?: number | null
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          activity_version?: number
          completed_at?: string | null
          course_edition_id?: number
          course_revision_id?: number
          id?: never
          last_activity_at?: string
          last_lecture_id?: number | null
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "course_enrollments_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_enrollments_course_revision_id_fkey"
            columns: ["course_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_enrollments_last_lecture_id_fkey"
            columns: ["last_lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      course_revisions: {
        Row: {
          change_summary: string
          change_type: string
          course_edition_id: number
          created_at: string
          id: number
          published_at: string | null
          revision_number: number
          status: string
          structure_hash: string
          supersedes_revision_id: number | null
        }
        Insert: {
          change_summary: string
          change_type?: string
          course_edition_id: number
          created_at?: string
          id?: never
          published_at?: string | null
          revision_number: number
          status?: string
          structure_hash: string
          supersedes_revision_id?: number | null
        }
        Update: {
          change_summary?: string
          change_type?: string
          course_edition_id?: number
          created_at?: string
          id?: never
          published_at?: string | null
          revision_number?: number
          status?: string
          structure_hash?: string
          supersedes_revision_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "course_revisions_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_revisions_supersedes_revision_id_fkey"
            columns: ["supersedes_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          canonical_course_key: string
          id: number
          primary_official_course_code: string | null
          status: string
          university_id: number
        }
        Insert: {
          canonical_course_key: string
          id: number
          primary_official_course_code?: string | null
          status?: string
          university_id: number
        }
        Update: {
          canonical_course_key?: string
          id?: number
          primary_official_course_code?: string | null
          status?: string
          university_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "courses_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courses_university_id_fkey"
            columns: ["university_id"]
            isOneToOne: false
            referencedRelation: "universities"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_object_detail_blocks: {
        Row: {
          block_type: string
          body: string
          course_edition_id: number | null
          created_at: string
          evidence_url: string | null
          id: number
          learning_object_id: number
          provenance: string
          sort_order: number
          status: string
        }
        Insert: {
          block_type: string
          body: string
          course_edition_id?: number | null
          created_at?: string
          evidence_url?: string | null
          id?: never
          learning_object_id: number
          provenance: string
          sort_order?: number
          status?: string
        }
        Update: {
          block_type?: string
          body?: string
          course_edition_id?: number | null
          created_at?: string
          evidence_url?: string | null
          id?: never
          learning_object_id?: number
          provenance?: string
          sort_order?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_object_detail_blocks_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_object_detail_blocks_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_object_people: {
        Row: {
          affiliation_at_recording: string | null
          course_edition_id: number | null
          created_at: string
          display_name: string
          id: number
          learning_object_id: number
          role: string
          sort_order: number
          source_profile_url: string | null
        }
        Insert: {
          affiliation_at_recording?: string | null
          course_edition_id?: number | null
          created_at?: string
          display_name: string
          id?: never
          learning_object_id: number
          role: string
          sort_order?: number
          source_profile_url?: string | null
        }
        Update: {
          affiliation_at_recording?: string | null
          course_edition_id?: number | null
          created_at?: string
          display_name?: string
          id?: never
          learning_object_id?: number
          role?: string
          sort_order?: number
          source_profile_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_object_people_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_object_people_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_object_subjects: {
        Row: {
          created_at: string
          is_primary: boolean
          learning_object_id: number
          subject_id: number
        }
        Insert: {
          created_at?: string
          is_primary?: boolean
          learning_object_id: number
          subject_id: number
        }
        Update: {
          created_at?: string
          is_primary?: boolean
          learning_object_id?: number
          subject_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "learning_object_subjects_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_object_subjects_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      learning_objects: {
        Row: {
          academic_origin: string
          artwork_path: string | null
          canonical_authority_url: string
          canonical_title: string
          catalog_format: string
          catalog_published_at: string | null
          completeness_status: string
          created_at: string
          curriculum_role: string
          id: number
          last_verified_at: string
          level_confidence: string
          normalized_level: string
          official_source_id: number
          official_stage: string
          sequence_behavior: string
          slug: string
          source_published_at: string | null
          status: string
          summary: string
          thumbnail_attribution: string | null
          thumbnail_fetched_at: string | null
          thumbnail_height: number | null
          thumbnail_kind: string
          thumbnail_provider: string | null
          thumbnail_refresh_due_at: string | null
          thumbnail_source_id: string | null
          thumbnail_url: string
          thumbnail_width: number | null
          university_id: number
          updated_at: string
        }
        Insert: {
          academic_origin?: string
          artwork_path?: string | null
          canonical_authority_url: string
          canonical_title: string
          catalog_format?: string
          catalog_published_at?: string | null
          completeness_status: string
          created_at?: string
          curriculum_role: string
          id?: never
          last_verified_at: string
          level_confidence?: string
          normalized_level: string
          official_source_id: number
          official_stage: string
          sequence_behavior?: string
          slug: string
          source_published_at?: string | null
          status?: string
          summary: string
          thumbnail_attribution?: string | null
          thumbnail_fetched_at?: string | null
          thumbnail_height?: number | null
          thumbnail_kind?: string
          thumbnail_provider?: string | null
          thumbnail_refresh_due_at?: string | null
          thumbnail_source_id?: string | null
          thumbnail_url: string
          thumbnail_width?: number | null
          university_id: number
          updated_at?: string
        }
        Update: {
          academic_origin?: string
          artwork_path?: string | null
          canonical_authority_url?: string
          canonical_title?: string
          catalog_format?: string
          catalog_published_at?: string | null
          completeness_status?: string
          created_at?: string
          curriculum_role?: string
          id?: never
          last_verified_at?: string
          level_confidence?: string
          normalized_level?: string
          official_source_id?: number
          official_stage?: string
          sequence_behavior?: string
          slug?: string
          source_published_at?: string | null
          status?: string
          summary?: string
          thumbnail_attribution?: string | null
          thumbnail_fetched_at?: string | null
          thumbnail_height?: number | null
          thumbnail_kind?: string
          thumbnail_provider?: string | null
          thumbnail_refresh_due_at?: string | null
          thumbnail_source_id?: string | null
          thumbnail_url?: string
          thumbnail_width?: number | null
          university_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "learning_objects_official_source_id_fkey"
            columns: ["official_source_id"]
            isOneToOne: false
            referencedRelation: "official_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "learning_objects_university_id_fkey"
            columns: ["university_id"]
            isOneToOne: false
            referencedRelation: "universities"
            referencedColumns: ["id"]
          },
        ]
      }
      lecture_progress: {
        Row: {
          completed_at: string | null
          completion_reason: string | null
          completion_status: string
          course_edition_id: number
          course_revision_id: number
          duration_seconds: number | null
          id: number
          last_played_at: string
          lecture_id: number
          position_seconds: number
          source_item_id_at_last_progress: string | null
          sync_version: number
          updated_at: string
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          completion_reason?: string | null
          completion_status?: string
          course_edition_id: number
          course_revision_id: number
          duration_seconds?: number | null
          id?: never
          last_played_at?: string
          lecture_id: number
          position_seconds?: number
          source_item_id_at_last_progress?: string | null
          sync_version?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          completion_reason?: string | null
          completion_status?: string
          course_edition_id?: number
          course_revision_id?: number
          duration_seconds?: number | null
          id?: never
          last_played_at?: string
          lecture_id?: number
          position_seconds?: number
          source_item_id_at_last_progress?: string | null
          sync_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lecture_progress_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lecture_progress_course_revision_id_fkey"
            columns: ["course_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lecture_progress_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      lectures: {
        Row: {
          availability_status: string
          course_edition_id: number
          created_at: string
          duration_seconds: number | null
          id: number
          lecture_number: number
          section_label: string | null
          slug: string
          source_label: string
          source_url: string
          status: string
          summary: string | null
          title: string
          updated_at: string
        }
        Insert: {
          availability_status?: string
          course_edition_id: number
          created_at?: string
          duration_seconds?: number | null
          id?: never
          lecture_number: number
          section_label?: string | null
          slug: string
          source_label: string
          source_url: string
          status?: string
          summary?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          availability_status?: string
          course_edition_id?: number
          created_at?: string
          duration_seconds?: number | null
          id?: never
          lecture_number?: number
          section_label?: string | null
          slug?: string
          source_label?: string
          source_url?: string
          status?: string
          summary?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lectures_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          body: string
          client_request_id: string | null
          course_revision_id: number
          created_at: string
          deleted_at: string | null
          id: number
          learning_object_id: number
          lecture_id: number
          source_item_id_at_creation: string | null
          sync_version: number
          target_type: string
          timestamp_seconds: number | null
          updated_at: string
          user_id: string
        }
        Insert: {
          body: string
          client_request_id?: string | null
          course_revision_id: number
          created_at?: string
          deleted_at?: string | null
          id?: never
          learning_object_id: number
          lecture_id: number
          source_item_id_at_creation?: string | null
          sync_version?: number
          target_type?: string
          timestamp_seconds?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          client_request_id?: string | null
          course_revision_id?: number
          created_at?: string
          deleted_at?: string | null
          id?: never
          learning_object_id?: number
          lecture_id?: number
          source_item_id_at_creation?: string | null
          sync_version?: number
          target_type?: string
          timestamp_seconds?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_course_revision_id_fkey"
            columns: ["course_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      official_sources: {
        Row: {
          adapter_profile_key: string
          auto_publish: boolean
          canonical_url: string
          content_scope: string
          created_at: string
          default_language: string
          display_name: string
          external_source_id: string
          global_policy_binding: string
          id: number
          ingestion_enabled: boolean
          last_full_audit_at: string | null
          last_successful_sync_at: string | null
          official_evidence_url: string
          provider_kind: string
          source_state: string
          trust_tier: string
          university_id: number
          updated_at: string
        }
        Insert: {
          adapter_profile_key: string
          auto_publish?: boolean
          canonical_url: string
          content_scope: string
          created_at?: string
          default_language?: string
          display_name: string
          external_source_id: string
          global_policy_binding: string
          id?: never
          ingestion_enabled?: boolean
          last_full_audit_at?: string | null
          last_successful_sync_at?: string | null
          official_evidence_url: string
          provider_kind: string
          source_state?: string
          trust_tier: string
          university_id: number
          updated_at?: string
        }
        Update: {
          adapter_profile_key?: string
          auto_publish?: boolean
          canonical_url?: string
          content_scope?: string
          created_at?: string
          default_language?: string
          display_name?: string
          external_source_id?: string
          global_policy_binding?: string
          id?: never
          ingestion_enabled?: boolean
          last_full_audit_at?: string | null
          last_successful_sync_at?: string | null
          official_evidence_url?: string
          provider_kind?: string
          source_state?: string
          trust_tier?: string
          university_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "official_sources_university_id_fkey"
            columns: ["university_id"]
            isOneToOne: false
            referencedRelation: "universities"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          account_status: string
          created_at: string
          display_name: string | null
          increased_contrast_override: boolean | null
          locale: string
          reading_surface_preference: string | null
          reduced_motion_override: boolean | null
          reduced_transparency_override: boolean | null
          theme_preference: string
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          account_status?: string
          created_at?: string
          display_name?: string | null
          increased_contrast_override?: boolean | null
          locale?: string
          reading_surface_preference?: string | null
          reduced_motion_override?: boolean | null
          reduced_transparency_override?: boolean | null
          theme_preference?: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_status?: string
          created_at?: string
          display_name?: string | null
          increased_contrast_override?: boolean | null
          locale?: string
          reading_surface_preference?: string | null
          reduced_motion_override?: boolean | null
          reduced_transparency_override?: boolean | null
          theme_preference?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      revision_lectures: {
        Row: {
          course_revision_id: number
          lecture_id: number
          position: number
          required: boolean
        }
        Insert: {
          course_revision_id: number
          lecture_id: number
          position: number
          required?: boolean
        }
        Update: {
          course_revision_id?: number
          lecture_id?: number
          position?: number
          required?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "revision_lectures_course_revision_id_fkey"
            columns: ["course_revision_id"]
            isOneToOne: false
            referencedRelation: "course_revisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revision_lectures_lecture_id_fkey"
            columns: ["lecture_id"]
            isOneToOne: false
            referencedRelation: "lectures"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_learning_objects: {
        Row: {
          course_edition_id: number | null
          id: number
          learning_object_id: number
          saved_at: string
          user_id: string
        }
        Insert: {
          course_edition_id?: number | null
          id?: never
          learning_object_id: number
          saved_at?: string
          user_id: string
        }
        Update: {
          course_edition_id?: number | null
          id?: never
          learning_object_id?: number
          saved_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_learning_objects_course_edition_id_fkey"
            columns: ["course_edition_id"]
            isOneToOne: false
            referencedRelation: "course_editions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_learning_objects_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      spotlight_items: {
        Row: {
          created_at: string
          ends_at: string | null
          eyebrow: string
          feature_reason: string
          headline: string
          id: number
          learning_object_id: number
          short_description: string
          sort_order: number
          starts_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          ends_at?: string | null
          eyebrow: string
          feature_reason: string
          headline: string
          id?: never
          learning_object_id: number
          short_description: string
          sort_order?: number
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          ends_at?: string | null
          eyebrow?: string
          feature_reason?: string
          headline?: string
          id?: never
          learning_object_id?: number
          short_description?: string
          sort_order?: number
          starts_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "spotlight_items_learning_object_id_fkey"
            columns: ["learning_object_id"]
            isOneToOne: false
            referencedRelation: "learning_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      subjects: {
        Row: {
          created_at: string
          description: string | null
          id: number
          name: string
          parent_id: number | null
          slug: string
          sort_order: number
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: never
          name: string
          parent_id?: number | null
          slug: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: never
          name?: string
          parent_id?: number | null
          slug?: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subjects_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      universities: {
        Row: {
          country_code: string
          created_at: string
          id: number
          non_affiliation_copy: string
          official_domain: string
          official_name: string
          short_name: string
          slug: string
          status: string
          updated_at: string
        }
        Insert: {
          country_code: string
          created_at?: string
          id?: never
          non_affiliation_copy: string
          official_domain: string
          official_name: string
          short_name: string
          slug: string
          status?: string
          updated_at?: string
        }
        Update: {
          country_code?: string
          created_at?: string
          id?: never
          non_affiliation_copy?: string
          official_domain?: string
          official_name?: string
          short_name?: string
          slug?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      read_admin_operational_overview: {
        Args: { actor_id: string }
        Returns: Json
      }
      read_admin_catalog_metadata: {
        Args: { actor_id: string }
        Returns: Json
      }
      command_admin_catalog_metadata: {
        Args: { request_payload: Json }
        Returns: Json
      }
      advance_account_deletion: {
        Args: {
          requested_request_id: string
          requested_step: string
        }
        Returns: undefined
      }
      begin_account_deletion: {
        Args: {
          requested_idempotency_key: string
          requested_reauthenticated_at: string
          requested_retention_policy_version: string
          requested_user_id: string
        }
        Returns: string
      }
      begin_account_export: {
        Args: {
          requested_idempotency_key: string
          requested_user_id: string
        }
        Returns: string
      }
      create_learning_note: {
        Args: {
          requested_user_id: string
          requested_request_id: string
          requested_course_edition_id: number
          requested_course_revision_id: number
          requested_learning_object_id: number
          requested_lecture_id: number
          requested_source_item_id: string
          requested_body: string
          requested_timestamp_seconds?: number | null
        }
        Returns: Database["public"]["Tables"]["notes"]["Row"][]
      }
      finish_account_deletion: {
        Args: {
          requested_request_id: string
          requested_safe_error_code?: string | null
          requested_succeeded: boolean
        }
        Returns: undefined
      }
      finish_account_export: {
        Args: {
          requested_request_id: string
          requested_safe_error_code?: string | null
          requested_succeeded: boolean
        }
        Returns: undefined
      }
      persist_source_collection_inventory: {
        Args: { request_payload: Json }
        Returns: Json
      }
      publish_reviewed_catalog_change: {
        Args: { request_payload: Json }
        Returns: Json
      }
      record_course_activity: {
        Args: {
          expected_activity_version: number | null
          requested_course_edition_id: number
          requested_course_revision_id: number
          requested_learning_object_id: number
          requested_lecture_id: number
          requested_user_id: string
        }
        Returns: number
      }
      set_lecture_completion: {
        Args: {
          expected_sync_version?: number | null
          requested_completed: boolean
          requested_course_edition_id: number
          requested_course_revision_id: number
          requested_learning_object_id: number
          requested_lecture_id: number
          requested_source_item_id: string
          requested_user_id: string
        }
        Returns: number
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
