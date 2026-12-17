
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "document_chunks": {
                  Row: {
                    "chunk_index": number,"content": string,"content_hash": string,"created_at": string,"document_id": string,"embedding": string | null,"embedding_model": string | null,"id": string,"metadata": NonNullable<Json>,"page_number": number | null,"section": string | null,"study_space_id": string,"token_estimate": number | null,"user_id": string
                  }
                  Insert: {
                    "chunk_index": number,"content": string,"content_hash": string,"created_at"?: string,"document_id": string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"page_number"?: number | null,"section"?: string | null,"study_space_id": string,"token_estimate"?: number | null,"user_id": string
                  }
                  Update: {
                    "chunk_index"?: number,"content"?: string,"content_hash"?: string,"created_at"?: string,"document_id"?: string,"embedding"?: string | null,"embedding_model"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"page_number"?: number | null,"section"?: string | null,"study_space_id"?: string,"token_estimate"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_chunks_document_scope_fk"
      columns: ["document_id","study_space_id","user_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["id","study_space_id","user_id"]
    }
                  ]
                },"documents": {
                  Row: {
                    "chunk_count": number | null,"chunker_version": string | null,"content_hash": string | null,"created_at": string,"embedding_model": string | null,"file_size": number | null,"id": string,"mime_type": string | null,"name": string,"original_filename": string | null,"page_count": number | null,"processed_at": string | null,"processing_error": string | null,"processing_error_code": string | null,"processing_status": string,"source_type": string,"source_url": string | null,"storage_path": string | null,"study_space_id": string,"updated_at": string,"user_id": string
                  }
                  Insert: {
                    "chunk_count"?: number | null,"chunker_version"?: string | null,"content_hash"?: string | null,"created_at"?: string,"embedding_model"?: string | null,"file_size"?: number | null,"id"?: string,"mime_type"?: string | null,"name": string,"original_filename"?: string | null,"page_count"?: number | null,"processed_at"?: string | null,"processing_error"?: string | null,"processing_error_code"?: string | null,"processing_status"?: string,"source_type": string,"source_url"?: string | null,"storage_path"?: string | null,"study_space_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "chunk_count"?: number | null,"chunker_version"?: string | null,"content_hash"?: string | null,"created_at"?: string,"embedding_model"?: string | null,"file_size"?: number | null,"id"?: string,"mime_type"?: string | null,"name"?: string,"original_filename"?: string | null,"page_count"?: number | null,"processed_at"?: string | null,"processing_error"?: string | null,"processing_error_code"?: string | null,"processing_status"?: string,"source_type"?: string,"source_url"?: string | null,"storage_path"?: string | null,"study_space_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "documents_study_space_fk"
      columns: ["study_space_id","user_id"]
isOneToOne: false
      referencedRelation: "study_spaces"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"processing_jobs": {
                  Row: {
                    "attempts": number,"completed_at": string | null,"created_at": string,"document_id": string | null,"error_code": string | null,"error_message": string | null,"id": string,"job_type": string,"lock_token": string | null,"locked_until": string | null,"max_attempts": number,"progress": NonNullable<Json>,"run_after": string,"stage": string | null,"started_at": string | null,"status": string,"updated_at": string,"user_id": string
                  }
                  Insert: {
                    "attempts"?: number,"completed_at"?: string | null,"created_at"?: string,"document_id"?: string | null,"error_code"?: string | null,"error_message"?: string | null,"id"?: string,"job_type": string,"lock_token"?: string | null,"locked_until"?: string | null,"max_attempts"?: number,"progress"?: NonNullable<Json>,"run_after"?: string,"stage"?: string | null,"started_at"?: string | null,"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"completed_at"?: string | null,"created_at"?: string,"document_id"?: string | null,"error_code"?: string | null,"error_message"?: string | null,"id"?: string,"job_type"?: string,"lock_token"?: string | null,"locked_until"?: string | null,"max_attempts"?: number,"progress"?: NonNullable<Json>,"run_after"?: string,"stage"?: string | null,"started_at"?: string | null,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "processing_jobs_document_user_fk"
      columns: ["document_id","user_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["id","user_id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"full_name": string,"id": string,"program": string | null,"university": string | null,"updated_at": string,"year_of_study": number | null
                  }
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"full_name": string,"id": string,"program"?: string | null,"university"?: string | null,"updated_at"?: string,"year_of_study"?: number | null
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"full_name"?: string,"id"?: string,"program"?: string | null,"university"?: string | null,"updated_at"?: string,"year_of_study"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"study_spaces": {
                  Row: {
                    "course_code": string | null,"created_at": string,"description": string | null,"id": string,"name": string,"updated_at": string,"user_id": string
                  }
                  Insert: {
                    "course_code"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"name": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "course_code"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"usage_events": {
                  Row: {
                    "created_at": string,"event_name": string,"id": string,"metadata": NonNullable<Json>,"user_id": string | null
                  }
                  Insert: {
                    "created_at"?: string,"event_name": string,"id"?: string,"metadata"?: NonNullable<Json>,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"event_name"?: string,"id"?: string,"metadata"?: NonNullable<Json>,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "claim_processing_job":
{ Args: { "p_document_id": string,"p_lease_seconds": number }; Returns: {
              "attempts": number,
"completed_at": string | null,
"created_at": string,
"document_id": string | null,
"error_code": string | null,
"error_message": string | null,
"id": string,
"job_type": string,
"lock_token": string | null,
"locked_until": string | null,
"max_attempts": number,
"progress": NonNullable<Json>,
"run_after": string,
"stage": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "processing_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"complete_processing_job":
{ Args: { "p_chunk_count": number,"p_chunker_version": string,"p_embedding_model": string,"p_job_id": string,"p_lock_token": string,"p_page_count": number }; Returns: undefined
                           },
"embedding_chunks_used_since":
{ Args: { "p_since": string,"p_user_id": string }; Returns: number
                           },
"fail_processing_job":
{ Args: { "p_code": string,"p_job_id": string,"p_lock_token": string,"p_message": string,"p_retry_delay_seconds": number,"p_retryable": boolean }; Returns: undefined
                           },
"finalize_document_upload":
{ Args: { "p_document_id": string }; Returns: {
              "chunk_count": number | null,
"chunker_version": string | null,
"content_hash": string | null,
"created_at": string,
"embedding_model": string | null,
"file_size": number | null,
"id": string,
"mime_type": string | null,
"name": string,
"original_filename": string | null,
"page_count": number | null,
"processed_at": string | null,
"processing_error": string | null,
"processing_error_code": string | null,
"processing_status": string,
"source_type": string,
"source_url": string | null,
"storage_path": string | null,
"study_space_id": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "documents"
        isOneToOne: true
        isSetofReturn: false
      } },
"retry_document_processing":
{ Args: { "p_document_id": string }; Returns: {
              "attempts": number,
"completed_at": string | null,
"created_at": string,
"document_id": string | null,
"error_code": string | null,
"error_message": string | null,
"id": string,
"job_type": string,
"lock_token": string | null,
"locked_until": string | null,
"max_attempts": number,
"progress": NonNullable<Json>,
"run_after": string,
"stage": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "processing_jobs"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_chunk_embeddings":
{ Args: { "p_items": Json,"p_job_id": string,"p_lock_token": string }; Returns: number
                           },
"yield_processing_job":
{ Args: { "p_job_id": string,"p_lock_token": string,"p_progress": Json,"p_stage": string }; Returns: undefined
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

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
