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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      agendamentos: {
        Row: {
          access_code: string | null
          billing_source: string
          client_email: string | null
          client_id: string | null
          client_name: string
          client_phone: string
          covered_amount_cents: number
          created_at: string
          customer_subscription_id: string | null
          employee_id: string | null
          ends_at: string
          id: string
          itens_snapshot: NonNullable<Json>
          notes: string | null
          professional_id: string
          service_id: string
          service_list_price_cents: number | null
          service_snapshot_name: string
          service_snapshot_price_cents: number
          starts_at: string
          status: Database["public"]["Enums"]["appointment_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_code?: string | null
          billing_source?: string
          client_email?: string | null
          client_id?: string | null
          client_name: string
          client_phone: string
          covered_amount_cents?: number
          created_at?: string
          customer_subscription_id?: string | null
          employee_id?: string | null
          ends_at: string
          id?: string
          itens_snapshot?: NonNullable<Json>
          notes?: string | null
          professional_id: string
          service_id: string
          service_list_price_cents?: number | null
          service_snapshot_name: string
          service_snapshot_price_cents?: number
          starts_at: string
          status?: Database["public"]["Enums"]["appointment_status"]
          updated_at?: string
        }
        Update: {
          access_code?: string | null
          billing_source?: string
          client_email?: string | null
          client_id?: string | null
          client_name?: string
          client_phone?: string
          covered_amount_cents?: number
          created_at?: string
          customer_subscription_id?: string | null
          employee_id?: string | null
          ends_at?: string
          id?: string
          itens_snapshot?: NonNullable<Json>
          notes?: string | null
          professional_id?: string
          service_id?: string
          service_list_price_cents?: number | null
          service_snapshot_name?: string
          service_snapshot_price_cents?: number
          starts_at?: string
          status?: Database["public"]["Enums"]["appointment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agendamentos_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agendamentos_customer_subscription_id_fkey"
            columns: ["customer_subscription_id"]
            isOneToOne: false
            referencedRelation: "customer_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "funcionarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "servicos"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_event_log: {
        Row: {
          contact: string
          created_at: string
          id: number
          kind: string
        }
        ComputedFields: never
        Insert: {
          contact: string
          created_at?: string
          id?: never
          kind: string
        }
        Update: {
          contact?: string
          created_at?: string
          id?: never
          kind?: string
        }
        Relationships: []
      }
      bloqueios: {
        Row: {
          created_at: string
          ends_at: string
          id: string
          professional_id: string
          reason: string | null
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at: string
          id?: string
          professional_id: string
          reason?: string | null
          starts_at: string
        }
        Update: {
          created_at?: string
          ends_at?: string
          id?: string
          professional_id?: string
          reason?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocks_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      bloqueios_funcionario: {
        Row: {
          created_at: string
          employee_id: string
          ends_at: string
          id: string
          reason: string | null
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          ends_at: string
          id?: string
          reason?: string | null
          starts_at: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          ends_at?: string
          id?: string
          reason?: string | null
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_blocks_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "funcionarios"
            referencedColumns: ["id"]
          },
        ]
      }
      clientes: {
        Row: {
          access_code: string | null
          created_at: string
          email: string | null
          id: string
          legacy_stripe_customer_id: string | null
          name: string
          notes: string | null
          phone: string
          professional_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          legacy_stripe_customer_id?: string | null
          name: string
          notes?: string | null
          phone: string
          professional_id: string
          updated_at?: string
        }
        Update: {
          access_code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          legacy_stripe_customer_id?: string | null
          name?: string
          notes?: string | null
          phone?: string
          professional_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clientes_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_subscriptions: {
        Row: {
          cancel_at: string | null
          canceled_at: string | null
          checkout_nonce: string | null
          client_id: string
          contracted_allowances: Json | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          legacy_stripe_customer_id: string | null
          plan_id: string
          professional_id: string
          status: string
          stripe_checkout_session_id: string | null
          stripe_customer_account_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          usage_allowed: boolean
        }
        ComputedFields: never
        Insert: {
          cancel_at?: string | null
          canceled_at?: string | null
          checkout_nonce?: string | null
          client_id: string
          contracted_allowances?: Json | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          legacy_stripe_customer_id?: string | null
          plan_id: string
          professional_id: string
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_customer_account_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          usage_allowed?: boolean
        }
        Update: {
          cancel_at?: string | null
          canceled_at?: string | null
          checkout_nonce?: string | null
          client_id?: string
          contracted_allowances?: Json | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          legacy_stripe_customer_id?: string | null
          plan_id?: string
          professional_id?: string
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_customer_account_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          usage_allowed?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "customer_subscriptions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "planos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_subscriptions_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      depoimentos: {
        Row: {
          client_name: string
          client_photo: string | null
          comment: string
          created_at: string
          id: string
          is_visible: boolean
          professional_id: string
          rating: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_name: string
          client_photo?: string | null
          comment: string
          created_at?: string
          id?: string
          is_visible?: boolean
          professional_id: string
          rating?: number
          updated_at?: string
        }
        Update: {
          client_name?: string
          client_photo?: string | null
          comment?: string
          created_at?: string
          id?: string
          is_visible?: boolean
          professional_id?: string
          rating?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "depoimentos_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      disponibilidade_funcionario: {
        Row: {
          created_at: string
          employee_id: string
          end_time: string
          id: string
          start_time: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          end_time: string
          id?: string
          start_time: string
          weekday: number
        }
        Update: {
          created_at?: string
          employee_id?: string
          end_time?: string
          id?: string
          start_time?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "employee_availability_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "funcionarios"
            referencedColumns: ["id"]
          },
        ]
      }
      faq: {
        Row: {
          answer: string
          created_at: string
          id: string
          professional_id: string
          question: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          answer: string
          created_at?: string
          id?: string
          professional_id: string
          question: string
          sort_order?: number
        }
        Update: {
          answer?: string
          created_at?: string
          id?: string
          professional_id?: string
          question?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "faq_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      funcionarios: {
        Row: {
          bio: string | null
          commission_percent: number
          created_at: string
          experience_years: number | null
          id: string
          is_active: boolean
          name: string
          photo_url: string | null
          professional_id: string
          services_done: number
          specialty: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bio?: string | null
          commission_percent?: number
          created_at?: string
          experience_years?: number | null
          id?: string
          is_active?: boolean
          name: string
          photo_url?: string | null
          professional_id: string
          services_done?: number
          specialty?: string | null
          updated_at?: string
        }
        Update: {
          bio?: string | null
          commission_percent?: number
          created_at?: string
          experience_years?: number | null
          id?: string
          is_active?: boolean
          name?: string
          photo_url?: string | null
          professional_id?: string
          services_done?: number
          specialty?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employees_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      galeria: {
        Row: {
          caption: string | null
          category: string | null
          created_at: string
          id: string
          image_url: string
          professional_id: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          category?: string | null
          created_at?: string
          id?: string
          image_url: string
          professional_id: string
          sort_order?: number
        }
        Update: {
          caption?: string | null
          category?: string | null
          created_at?: string
          id?: string
          image_url?: string
          professional_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "galeria_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      horarios: {
        Row: {
          created_at: string
          end_time: string
          id: string
          professional_id: string
          start_time: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_time: string
          id?: string
          professional_id: string
          start_time: string
          weekday: number
        }
        Update: {
          created_at?: string
          end_time?: string
          id?: string
          professional_id?: string
          start_time?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "availability_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          amount_cents: number
          application_fee_amount: number
          created_at: string
          currency: string
          id: string
          kind: string
          metadata: NonNullable<Json>
          professional_id: string | null
          provider: string
          provider_payment_id: string | null
          status: string
          subscription_id: string | null
          subscription_type: string
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number
          application_fee_amount?: number
          created_at?: string
          currency?: string
          id?: string
          kind?: string
          metadata?: NonNullable<Json>
          professional_id?: string | null
          provider: string
          provider_payment_id?: string | null
          status?: string
          subscription_id?: string | null
          subscription_type: string
        }
        Update: {
          amount_cents?: number
          application_fee_amount?: number
          created_at?: string
          currency?: string
          id?: string
          kind?: string
          metadata?: NonNullable<Json>
          professional_id?: string | null
          provider?: string
          provider_payment_id?: string | null
          status?: string
          subscription_id?: string | null
          subscription_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      plano_servicos: {
        Row: {
          created_at: string
          id: string
          plan_id: string
          quantidade: number
          servico_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          plan_id: string
          quantidade?: number
          servico_id: string
        }
        Update: {
          created_at?: string
          id?: string
          plan_id?: string
          quantidade?: number
          servico_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plano_servicos_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "planos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plano_servicos_servico_id_fkey"
            columns: ["servico_id"]
            isOneToOne: false
            referencedRelation: "servicos"
            referencedColumns: ["id"]
          },
        ]
      }
      planos: {
        Row: {
          created_at: string
          description: string | null
          grace_usage_days: number
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          periodicity: string
          price_cents: number
          professional_id: string
          requires_account: boolean
          stripe_price_id: string | null
          stripe_product_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          grace_usage_days?: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          periodicity?: string
          price_cents?: number
          professional_id: string
          requires_account?: boolean
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          grace_usage_days?: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          periodicity?: string
          price_cents?: number
          professional_id?: string
          requires_account?: boolean
          stripe_price_id?: string | null
          stripe_product_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "planos_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      produtos: {
        Row: {
          created_at: string
          description: string | null
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          price_cents: number
          professional_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          price_cents?: number
          professional_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          price_cents?: number
          professional_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "produtos_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      profissionais: {
        Row: {
          address: string | null
          banner_url: string | null
          brand_color: string
          business_name: string
          button_style: string
          category: string | null
          city: string | null
          corner_radius: string
          created_at: string
          description: string | null
          differentials: string | null
          email: string | null
          facebook: string | null
          id: string
          instagram: string | null
          lat: number | null
          linkedin: string | null
          lng: number | null
          logo_url: string | null
          mission: string | null
          msg_cancelled: string | null
          msg_confirmed: string | null
          opening_hours_display: string | null
          owner_name: string | null
          phone: string | null
          privacy_policy: string | null
          secondary_color: string | null
          show_employees: boolean
          slug: string
          story: string | null
          tagline: string | null
          terms: string | null
          theme_colors: Json | null
          theme_mode: string
          tiktok: string | null
          timezone: string
          updated_at: string
          user_id: string
          values_text: string | null
          video_url: string | null
          website: string | null
          whatsapp: string | null
          youtube: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          banner_url?: string | null
          brand_color?: string
          business_name: string
          button_style?: string
          category?: string | null
          city?: string | null
          corner_radius?: string
          created_at?: string
          description?: string | null
          differentials?: string | null
          email?: string | null
          facebook?: string | null
          id?: string
          instagram?: string | null
          lat?: number | null
          linkedin?: string | null
          lng?: number | null
          logo_url?: string | null
          mission?: string | null
          msg_cancelled?: string | null
          msg_confirmed?: string | null
          opening_hours_display?: string | null
          owner_name?: string | null
          phone?: string | null
          privacy_policy?: string | null
          secondary_color?: string | null
          show_employees?: boolean
          slug: string
          story?: string | null
          tagline?: string | null
          terms?: string | null
          theme_colors?: Json | null
          theme_mode?: string
          tiktok?: string | null
          timezone?: string
          updated_at?: string
          user_id: string
          values_text?: string | null
          video_url?: string | null
          website?: string | null
          whatsapp?: string | null
          youtube?: string | null
        }
        Update: {
          address?: string | null
          banner_url?: string | null
          brand_color?: string
          business_name?: string
          button_style?: string
          category?: string | null
          city?: string | null
          corner_radius?: string
          created_at?: string
          description?: string | null
          differentials?: string | null
          email?: string | null
          facebook?: string | null
          id?: string
          instagram?: string | null
          lat?: number | null
          linkedin?: string | null
          lng?: number | null
          logo_url?: string | null
          mission?: string | null
          msg_cancelled?: string | null
          msg_confirmed?: string | null
          opening_hours_display?: string | null
          owner_name?: string | null
          phone?: string | null
          privacy_policy?: string | null
          secondary_color?: string | null
          show_employees?: boolean
          slug?: string
          story?: string | null
          tagline?: string | null
          terms?: string | null
          theme_colors?: Json | null
          theme_mode?: string
          tiktok?: string | null
          timezone?: string
          updated_at?: string
          user_id?: string
          values_text?: string | null
          video_url?: string | null
          website?: string | null
          whatsapp?: string | null
          youtube?: string | null
        }
        Relationships: []
      }
      public_contact_attempts: {
        Row: {
          contact: string
          created_at: string
          id: number
          op: string
        }
        ComputedFields: never
        Insert: {
          contact: string
          created_at?: string
          id?: never
          op: string
        }
        Update: {
          contact?: string
          created_at?: string
          id?: never
          op?: string
        }
        Relationships: []
      }
      saas_payments: {
        Row: {
          amount_cents: number
          asaas_payment_id: string
          billing_type: string | null
          created_at: string
          due_date: string | null
          id: string
          invoice_url: string | null
          metadata: NonNullable<Json>
          paid_at: string | null
          status: string
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number
          asaas_payment_id: string
          billing_type?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          invoice_url?: string | null
          metadata?: NonNullable<Json>
          paid_at?: string | null
          status?: string
          subscription_id: string
        }
        Update: {
          amount_cents?: number
          asaas_payment_id?: string
          billing_type?: string | null
          created_at?: string
          due_date?: string | null
          id?: string
          invoice_url?: string | null
          metadata?: NonNullable<Json>
          paid_at?: string | null
          status?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saas_payments_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "saas_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      saas_plans: {
        Row: {
          annual_price_cents: number
          created_at: string
          description: string | null
          features: NonNullable<Json>
          id: string
          is_active: boolean
          monthly_price_cents: number
          name: string
          slug: string
          trial_days: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          annual_price_cents?: number
          created_at?: string
          description?: string | null
          features?: NonNullable<Json>
          id?: string
          is_active?: boolean
          monthly_price_cents?: number
          name: string
          slug: string
          trial_days?: number
          updated_at?: string
        }
        Update: {
          annual_price_cents?: number
          created_at?: string
          description?: string | null
          features?: NonNullable<Json>
          id?: string
          is_active?: boolean
          monthly_price_cents?: number
          name?: string
          slug?: string
          trial_days?: number
          updated_at?: string
        }
        Relationships: []
      }
      saas_subscriptions: {
        Row: {
          asaas_customer_id: string | null
          asaas_subscription_id: string | null
          cancel_at: string | null
          canceled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          failure_count: number
          id: string
          professional_id: string
          saas_plan_id: string
          status: string
          trial_ends_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          asaas_customer_id?: string | null
          asaas_subscription_id?: string | null
          cancel_at?: string | null
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          failure_count?: number
          id?: string
          professional_id: string
          saas_plan_id: string
          status?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          asaas_customer_id?: string | null
          asaas_subscription_id?: string | null
          cancel_at?: string | null
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          failure_count?: number
          id?: string
          professional_id?: string
          saas_plan_id?: string
          status?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "saas_subscriptions_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saas_subscriptions_saas_plan_id_fkey"
            columns: ["saas_plan_id"]
            isOneToOne: false
            referencedRelation: "saas_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      servicos: {
        Row: {
          category: string | null
          created_at: string
          description: string | null
          duration_minutes: number
          id: string
          image_url: string | null
          is_active: boolean
          name: string
          price_cents: number
          professional_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          created_at?: string
          description?: string | null
          duration_minutes: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          name: string
          price_cents?: number
          professional_id: string
          updated_at?: string
        }
        Update: {
          category?: string | null
          created_at?: string
          description?: string | null
          duration_minutes?: number
          id?: string
          image_url?: string | null
          is_active?: boolean
          name?: string
          price_cents?: number
          professional_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "services_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      servicos_funcionario: {
        Row: {
          created_at: string
          employee_id: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          service_id: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_services_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "funcionarios"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_services_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "servicos"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_accounts: {
        Row: {
          account_status: string
          charges_enabled: boolean
          connected_at: string | null
          created_at: string
          details_submitted: boolean
          id: string
          last_error: Json | null
          metadata: NonNullable<Json>
          payouts_enabled: boolean
          portal_configuration_id: string | null
          professional_id: string
          requirements: NonNullable<Json>
          saas_application_fee_amount: number
          stripe_account_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_status?: string
          charges_enabled?: boolean
          connected_at?: string | null
          created_at?: string
          details_submitted?: boolean
          id?: string
          last_error?: Json | null
          metadata?: NonNullable<Json>
          payouts_enabled?: boolean
          portal_configuration_id?: string | null
          professional_id: string
          requirements?: NonNullable<Json>
          saas_application_fee_amount?: number
          stripe_account_id: string
          updated_at?: string
        }
        Update: {
          account_status?: string
          charges_enabled?: boolean
          connected_at?: string | null
          created_at?: string
          details_submitted?: boolean
          id?: string
          last_error?: Json | null
          metadata?: NonNullable<Json>
          payouts_enabled?: boolean
          portal_configuration_id?: string | null
          professional_id?: string
          requirements?: NonNullable<Json>
          saas_application_fee_amount?: number
          stripe_account_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_accounts_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: true
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_periods: {
        Row: {
          allowances: NonNullable<Json>
          created_at: string
          id: string
          period_end: string
          period_start: string
          status: string
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          allowances: NonNullable<Json>
          created_at?: string
          id?: string
          period_end: string
          period_start: string
          status?: string
          subscription_id: string
        }
        Update: {
          allowances?: NonNullable<Json>
          created_at?: string
          id?: string
          period_end?: string
          period_start?: string
          status?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_periods_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "customer_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_usage: {
        Row: {
          appointment_id: string
          id: string
          period_id: string
          quantity: number
          servico_id: string
          subscription_id: string
          used_at: string
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          id?: string
          period_id: string
          quantity?: number
          servico_id: string
          subscription_id: string
          used_at?: string
        }
        Update: {
          appointment_id?: string
          id?: string
          period_id?: string
          quantity?: number
          servico_id?: string
          subscription_id?: string
          used_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_usage_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "agendamentos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_usage_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "booking_revenue_split"
            referencedColumns: ["appointment_id"]
          },
          {
            foreignKeyName: "subscription_usage_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "subscription_periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_usage_servico_id_fkey"
            columns: ["servico_id"]
            isOneToOne: false
            referencedRelation: "servicos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_usage_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "customer_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      team_members: {
        Row: {
          created_at: string
          professional_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          professional_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          professional_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      user_security: {
        Row: {
          created_at: string
          mfa_enabled: boolean
          password_changed_at: string
          role: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          mfa_enabled?: boolean
          password_changed_at?: string
          role?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          mfa_enabled?: boolean
          password_changed_at?: string
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      webhook_events: {
        Row: {
          attempts: number
          created_at: string
          event_id: string
          id: number
          last_error: string | null
          payload: NonNullable<Json>
          processed_at: string | null
          provider: string
          status: string
          type: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          event_id: string
          id?: never
          last_error?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          provider: string
          status?: string
          type: string
        }
        Update: {
          attempts?: number
          created_at?: string
          event_id?: string
          id?: never
          last_error?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          provider?: string
          status?: string
          type?: string
        }
        Relationships: []
      }
    }
    Views: {
      booking_revenue_split: {
        Row: {
          appointment_id: string | null
          billing_source: string | null
          charged_amount_cents: number | null
          commercial_price_cents: number | null
          covered_amount_cents: number | null
          customer_subscription_id: string | null
          professional_id: string | null
          revenue_category: string | null
          service_snapshot_name: string | null
          starts_at: string | null
          status: Database["public"]["Enums"]["appointment_status"] | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          billing_source?: string | null
          charged_amount_cents?: number | null
          commercial_price_cents?: never
          covered_amount_cents?: number | null
          customer_subscription_id?: string | null
          professional_id?: string | null
          revenue_category?: never
          service_snapshot_name?: string | null
          starts_at?: string | null
          status?: Database["public"]["Enums"]["appointment_status"] | null
        }
        Update: {
          appointment_id?: string | null
          billing_source?: string | null
          charged_amount_cents?: number | null
          commercial_price_cents?: never
          covered_amount_cents?: number | null
          customer_subscription_id?: string | null
          professional_id?: string | null
          revenue_category?: never
          service_snapshot_name?: string | null
          starts_at?: string | null
          status?: Database["public"]["Enums"]["appointment_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "agendamentos_customer_subscription_id_fkey"
            columns: ["customer_subscription_id"]
            isOneToOne: false
            referencedRelation: "customer_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_revenue_split: {
        Row: {
          amount_cents: number | null
          application_fee_amount: number | null
          created_at: string | null
          kind: string | null
          payment_transaction_id: string | null
          professional_id: string | null
          provider: string | null
          revenue_class: string | null
          status: string | null
          subscription_type: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number | null
          application_fee_amount?: number | null
          created_at?: string | null
          kind?: string | null
          payment_transaction_id?: string | null
          professional_id?: string | null
          provider?: string | null
          revenue_class?: never
          status?: string | null
          subscription_type?: string | null
        }
        Update: {
          amount_cents?: number | null
          application_fee_amount?: number | null
          created_at?: string | null
          kind?: string | null
          payment_transaction_id?: string | null
          professional_id?: string | null
          provider?: string | null
          revenue_class?: never
          status?: string | null
          subscription_type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_professional_id_fkey"
            columns: ["professional_id"]
            isOneToOne: false
            referencedRelation: "profissionais"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      book_with_subscription: {
        Args: {
          _client_email: string
          _client_name: string
          _client_phone: string
          _code: string
          _contact: string
          _employee_id: string
          _ends_at: string
          _notes: string
          _professional_id: string
          _service_id: string
          _starts_at: string
          _subscription_id: string
        }
        Returns: {
          access_code: string
          id: string
        }[]
      }
      check_contact_rate_limit: {
        Args: { _contact: string; _max: number; _op: string; _window: string }
        Returns: boolean
      }
      client_cancel_appointment: {
        Args: { _code: string; _contact: string; _id: string }
        Returns: boolean
      }
      client_reschedule_appointment: {
        Args: {
          _code: string
          _contact: string
          _id: string
          _starts_at: string
        }
        Returns: boolean
      }
      client_subscription_dashboard: {
        Args: { _code: string; _contact: string }
        Returns: Json
      }
      current_user_role: { Args: Record<PropertyKey, never>; Returns: string }
      generate_access_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_busy_slots: {
        Args: { _from: string; _professional_id: string; _to: string }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      get_employee_busy_slots: {
        Args: { _employee_id: string; _from: string; _to: string }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      get_my_professional: {
        Args: Record<PropertyKey, never>
        Returns: {
          address: string | null
          banner_url: string | null
          brand_color: string
          business_name: string
          button_style: string
          category: string | null
          city: string | null
          corner_radius: string
          created_at: string
          description: string | null
          differentials: string | null
          email: string | null
          facebook: string | null
          id: string
          instagram: string | null
          lat: number | null
          linkedin: string | null
          lng: number | null
          logo_url: string | null
          mission: string | null
          msg_cancelled: string | null
          msg_confirmed: string | null
          opening_hours_display: string | null
          owner_name: string | null
          phone: string | null
          privacy_policy: string | null
          secondary_color: string | null
          show_employees: boolean
          slug: string
          story: string | null
          tagline: string | null
          terms: string | null
          theme_colors: Json | null
          theme_mode: string
          tiktok: string | null
          timezone: string
          updated_at: string
          user_id: string
          values_text: string | null
          video_url: string | null
          website: string | null
          whatsapp: string | null
          youtube: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "profissionais"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_subscription_benefits: {
        Args: { _code: string; _contact: string; _professional_id: string }
        Returns: {
          current_period_end: string
          plan_id: string
          plan_name: string
          quantity: number
          remaining: number
          service_id: string
          service_name: string
          status: string
          subscription_id: string
          used: number
        }[]
      }
      has_role: { Args: { p_role: string }; Returns: boolean }
      is_owner_of_employee: { Args: { _employee_id: string }; Returns: boolean }
      is_owner_of_professional: {
        Args: { _professional_id: string }
        Returns: boolean
      }
      is_valid_allowance_map: { Args: { _value: Json }; Returns: boolean }
      list_team_members: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          mfa_enabled: boolean
          password_changed_at: string
          role: string
          user_id: string
        }[]
      }
      log_auth_event: {
        Args: { p_contact: string; p_kind: string }
        Returns: boolean
      }
      log_login_failed: { Args: { p_contact: string }; Returns: boolean }
      lookup_client_appointments: {
        Args: { _code: string; _contact: string }
        Returns: {
          client_name: string
          duration_minutes: number
          employee_id: string
          ends_at: string
          id: string
          professional_business_name: string
          professional_id: string
          professional_slug: string
          professional_timezone: string
          service_name: string
          starts_at: string
          status: Database["public"]["Enums"]["appointment_status"]
        }[]
      }
      lookup_client_subscriptions: {
        Args: { _code: string; _contact: string; _professional_id?: string }
        Returns: {
          cancel_at: string
          client_name: string
          current_period_end: string
          current_period_start: string
          id: string
          plan_name: string
          plan_periodicity: string
          plan_price_cents: number
          professional_business_name: string
          professional_id: string
          professional_slug: string
          status: string
        }[]
      }
      normalize_booking_contact: { Args: { _value: string }; Returns: string }
      owner_subscription_dashboard: {
        Args: {
          _filter?: string
          _page?: number
          _professional_id: string
          _search?: string
        }
        Returns: Json
      }
      save_customer_plan: {
        Args: {
          _description: string
          _image_url: string
          _is_active: boolean
          _name: string
          _periodicity: string
          _plan_id: string
          _price_cents: number
          _professional_id: string
          _services: Json
        }
        Returns: string
      }
      session_is_compliant: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      set_mfa_enabled: { Args: { p_enabled: boolean }; Returns: boolean }
      set_plan_stripe_ids: {
        Args: {
          _periodicity?: string
          _plan_id: string
          _professional_id: string
          _stripe_price_id: string
          _stripe_product_id: string
        }
        Returns: {
          id: string
          periodicity: string
          stripe_price_id: string
          stripe_product_id: string
        }[]
      }
      set_user_role: {
        Args: { p_role: string; p_user_id: string }
        Returns: boolean
      }
      subscription_display: { Args: { _id: string }; Returns: Json }
      touch_password_change: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
    }
    Enums: {
      appointment_status: "confirmed" | "cancelled" | "completed"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      appointment_status: ["confirmed", "cancelled", "completed"],
    },
  },
} as const
