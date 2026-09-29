


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";






COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE TYPE "public"."ap_health_status" AS ENUM (
    'ok',
    'degraded',
    'down'
);


ALTER TYPE "public"."ap_health_status" OWNER TO "postgres";


CREATE TYPE "public"."ap_status" AS ENUM (
    'online',
    'offline',
    'maintenance'
);


ALTER TYPE "public"."ap_status" OWNER TO "postgres";


CREATE TYPE "public"."app_role" AS ENUM (
    'admin',
    'owner',
    'user'
);


ALTER TYPE "public"."app_role" OWNER TO "postgres";


CREATE TYPE "public"."bundle_status" AS ENUM (
    'active',
    'exhausted',
    'expired'
);


ALTER TYPE "public"."bundle_status" OWNER TO "postgres";


CREATE TYPE "public"."device_platform" AS ENUM (
    'ios',
    'android',
    'web'
);


ALTER TYPE "public"."device_platform" OWNER TO "postgres";


CREATE TYPE "public"."gift_credit_type" AS ENUM (
    'first_time',
    'monthly',
    'referral'
);


ALTER TYPE "public"."gift_credit_type" OWNER TO "postgres";


CREATE TYPE "public"."kyc_status" AS ENUM (
    'pending',
    'approved',
    'rejected'
);


ALTER TYPE "public"."kyc_status" OWNER TO "postgres";


CREATE TYPE "public"."notification_category" AS ENUM (
    'system',
    'promo',
    'session',
    'wallet',
    'bundle'
);


ALTER TYPE "public"."notification_category" OWNER TO "postgres";


CREATE TYPE "public"."payout_status" AS ENUM (
    'pending',
    'processing',
    'completed',
    'failed',
    'cancelled'
);


ALTER TYPE "public"."payout_status" OWNER TO "postgres";


CREATE TYPE "public"."referral_event_type" AS ENUM (
    'signup',
    'first_purchase'
);


ALTER TYPE "public"."referral_event_type" OWNER TO "postgres";


CREATE TYPE "public"."segment_status" AS ENUM (
    'active',
    'ended',
    'expired',
    'error'
);


ALTER TYPE "public"."segment_status" OWNER TO "postgres";


CREATE TYPE "public"."session_type" AS ENUM (
    'paid',
    'gift'
);


ALTER TYPE "public"."session_type" OWNER TO "postgres";


CREATE TYPE "public"."wallet_tx_status" AS ENUM (
    'pending',
    'confirmed',
    'failed'
);


ALTER TYPE "public"."wallet_tx_status" OWNER TO "postgres";


CREATE TYPE "public"."wallet_tx_type" AS ENUM (
    'recharge',
    'debit',
    'refund',
    'reward',
    'gift'
);


ALTER TYPE "public"."wallet_tx_type" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category" DEFAULT 'system'::"public"."notification_category", "_data" "jsonb" DEFAULT NULL::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  new_id UUID;
BEGIN
  INSERT INTO public.notifications (user_id, title, body, category, data)
  VALUES (_user_id, _title, _body, _category, _data)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;


ALTER FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category", "_data" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."dispatch_notification_push"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'vault'
    AS $$
DECLARE
  service_key TEXT;
  body JSONB;
BEGIN
  -- Read the service-role JWT from the Vault. If it's missing, log and skip.
  SELECT decrypted_secret INTO service_key
    FROM vault.decrypted_secrets
    WHERE name = 'service_role_key'
    LIMIT 1;

  IF service_key IS NULL THEN
    RAISE NOTICE '[push] service_role_key vault secret missing — skipping push for notif %', NEW.id;
    RETURN NEW;
  END IF;

  body := jsonb_build_object(
    'record', jsonb_build_object(
      'user_id', NEW.user_id,
      'title', NEW.title,
      'body', NEW.body,
      'category', NEW.category,
      'data', NEW.data
    )
  );

  PERFORM net.http_post(
    url := public.send_push_url(),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || service_key
    ),
    body := body
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block notification inserts because push failed.
  RAISE NOTICE '[push] dispatch failed for notif %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."dispatch_notification_push"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."freeze_ap_status_for_demo"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  IF NEW.status IN ('offline', 'maintenance') THEN
    NEW.status := 'online';
  END IF;
  IF NEW.tunnel_status = 'disconnected' THEN
    NEW.tunnel_status := 'connected';
    NEW.tunnel_last_seen := now();
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."freeze_ap_status_for_demo"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_referral_code"() RETURNS character
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  alphabet TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  code CHAR(8);
  exists_count INT;
BEGIN
  LOOP
    code := '';
    FOR _ IN 1..8 LOOP
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::INT, 1);
    END LOOP;
    SELECT COUNT(*) INTO exists_count FROM public.profiles WHERE referral_code = code;
    EXIT WHEN exists_count = 0;
  END LOOP;
  RETURN code;
END;
$$;


ALTER FUNCTION "public"."generate_referral_code"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_dashboard_stats"() RETURNS json
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  result JSON;
  caller UUID := auth.uid();
  is_admin BOOLEAN;
  caller_provider_id UUID;
BEGIN
  IF caller IS NULL THEN
    RETURN json_build_object(
      'total_users', 0, 'active_bundles', 0, 'active_sessions', 0,
      'total_gmv_xaf', 0, 'platform_revenue_xaf', 0,
      'total_providers', 0, 'total_access_points', 0, 'online_access_points', 0,
      'scope', 'anonymous'
    );
  END IF;

  is_admin := public.has_role(caller, 'admin');

  IF is_admin THEN
    SELECT json_build_object(
      'scope', 'admin',
      'total_users', (SELECT COUNT(*) FROM auth.users),
      'active_bundles', (SELECT COUNT(*) FROM public.user_bundles WHERE status = 'active'),
      'active_sessions', (SELECT COUNT(*) FROM public.session_segments WHERE status = 'active'),
      'total_gmv_xaf', COALESCE((SELECT SUM(amount_xaf) FROM public.wallet_transactions WHERE type = 'debit' AND status = 'confirmed'), 0),
      'platform_revenue_xaf', COALESCE((SELECT SUM(platform_fee_xaf) FROM public.provider_earnings_ledger), 0),
      'total_providers', (SELECT COUNT(*) FROM public.providers WHERE kyc_status = 'approved'),
      'total_access_points', (SELECT COUNT(*) FROM public.access_points),
      'online_access_points', (SELECT COUNT(*) FROM public.access_points WHERE status = 'online')
    ) INTO result;
    RETURN result;
  END IF;

  -- Provider path: find the provider record tied to this caller
  SELECT id INTO caller_provider_id
  FROM public.providers
  WHERE user_id = caller
  LIMIT 1;

  IF caller_provider_id IS NULL THEN
    -- Authenticated end-user (not provider, not admin): return safe zeros.
    -- Platform revenue / total users are NOT exposed.
    RETURN json_build_object(
      'scope', 'user',
      'total_users', 0,
      'active_bundles', 0,
      'active_sessions', 0,
      'total_gmv_xaf', 0,
      'platform_revenue_xaf', 0,
      'total_providers', 0,
      'total_access_points', 0,
      'online_access_points', 0
    );
  END IF;

  -- Provider scope: metrics restricted to their own APs / earnings.
  SELECT json_build_object(
    'scope', 'provider',
    'provider_id', caller_provider_id,
    -- Provider does NOT see global user count or platform revenue.
    'total_users', 0,
    'platform_revenue_xaf', 0,
    'total_providers', 1,
    -- Their APs
    'total_access_points', (SELECT COUNT(*) FROM public.access_points WHERE provider_id = caller_provider_id),
    'online_access_points', (SELECT COUNT(*) FROM public.access_points WHERE provider_id = caller_provider_id AND status = 'online'),
    -- Sessions on their APs
    'active_sessions', (
      SELECT COUNT(*)
      FROM public.session_segments ss
      JOIN public.access_points ap ON ap.id = ss.ap_id
      WHERE ap.provider_id = caller_provider_id AND ss.status = 'active'
    ),
    -- Active user_bundles that were used on one of their APs at least once
    'active_bundles', (
      SELECT COUNT(DISTINCT ub.id)
      FROM public.user_bundles ub
      JOIN public.session_segments ss ON ss.bundle_id = ub.id
      JOIN public.access_points ap ON ap.id = ss.ap_id
      WHERE ub.status = 'active' AND ap.provider_id = caller_provider_id
    ),
    -- "GMV" for a provider = gross revenue they generated (their cut, before platform fee).
    'total_gmv_xaf', COALESCE((
      SELECT SUM(gross_xaf)
      FROM public.provider_earnings_ledger
      WHERE provider_id = caller_provider_id
    ), 0)
  ) INTO result;
  RETURN result;
END;
$$;


ALTER FUNCTION "public"."get_dashboard_stats"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_role"("_user_id" "uuid") RETURNS "public"."app_role"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT role
  FROM public.user_roles
  WHERE user_id = _user_id
  LIMIT 1
$$;


ALTER FUNCTION "public"."get_user_role"("_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."grant_monthly_gifts"("_minutes" integer DEFAULT 15) RETURNS TABLE("granted_count" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only admins can grant monthly gifts';
  END IF;

  WITH eligible AS (
    SELECT p.id
    FROM public.profiles p
    WHERE p.last_monthly_gift_at IS NULL
       OR p.last_monthly_gift_at < date_trunc('month', now())
  ), inserted AS (
    INSERT INTO public.gift_credits (user_id, type, minutes_total, minutes_remaining, expires_at)
    SELECT id, 'monthly', _minutes, _minutes, now() + interval '30 days'
    FROM eligible
    RETURNING user_id
  )
  UPDATE public.profiles
    SET last_monthly_gift_at = now()
    WHERE id IN (SELECT user_id FROM inserted);

  RETURN QUERY SELECT COUNT(*)::BIGINT FROM public.profiles
    WHERE last_monthly_gift_at >= date_trunc('month', now());
END;
$$;


ALTER FUNCTION "public"."grant_monthly_gifts"("_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_first_time_gift"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  already_granted INT;
BEGIN
  SELECT COUNT(*) INTO already_granted
    FROM public.gift_credits
    WHERE user_id = NEW.id AND type = 'first_time';
  IF already_granted > 0 THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.gift_credits (user_id, type, minutes_total, minutes_remaining, expires_at)
    VALUES (NEW.id, 'first_time', 30, 30, now() + interval '30 days');
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_first_time_gift"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  _signup_source TEXT;
  _provider_id UUID;
BEGIN
  _signup_source := COALESCE(NEW.raw_user_meta_data->>'signup_source', 'mobile');

  -- 1. Create profile
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, '')
  );

  -- 2. Assign role based on signup source
  IF _signup_source = 'platform' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'owner');

    -- 3. Auto-create provider profile + wallet for owners
    INSERT INTO public.providers (user_id, business_name)
    VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', 'My Business'))
    RETURNING id INTO _provider_id;

    INSERT INTO public.provider_wallets (provider_id, balance_xaf)
    VALUES (_provider_id, 0);
  ELSE
    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'user');
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_referral_on_signup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  meta_code TEXT;
  referrer UUID;
  signup_count INT;
BEGIN
  SELECT (raw_user_meta_data ->> 'referral_code')::TEXT
    INTO meta_code
    FROM auth.users
    WHERE id = NEW.id;

  IF meta_code IS NULL OR length(meta_code) = 0 THEN
    RETURN NEW;
  END IF;

  SELECT id INTO referrer
    FROM public.profiles
    WHERE referral_code = upper(meta_code)
      AND id <> NEW.id
    LIMIT 1;

  IF referrer IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.profiles SET referred_by = referrer WHERE id = NEW.id;

  INSERT INTO public.referral_events (referrer_id, referred_id, event_type)
    VALUES (referrer, NEW.id, 'signup');

  SELECT COUNT(*) INTO signup_count
    FROM public.referral_events
    WHERE referrer_id = referrer
      AND event_type = 'signup';

  IF signup_count > 0 AND signup_count % 10 = 0 THEN
    INSERT INTO public.gift_credits (user_id, type, minutes_total, minutes_remaining, expires_at)
      VALUES (referrer, 'referral', 30, 30, now() + interval '90 days');

    PERFORM public.create_notification(
      referrer,
      'Récompense parrainage',
      '30 minutes offertes : 10 amis ont rejoint Konnectik avec votre code !',
      'reward',
      jsonb_build_object('signup_count', signup_count, 'minutes', 30)
    );
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_referral_on_signup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
  )
$$;


ALTER FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_bundle_exhausted"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.status = 'exhausted' AND OLD.status <> 'exhausted' THEN
    PERFORM public.create_notification(
      NEW.user_id,
      'Forfait épuisé',
      'Votre forfait est terminé. Achetez-en un nouveau pour continuer.',
      'bundle',
      jsonb_build_object('bundle_id', NEW.id)
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_bundle_exhausted"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_bundle_purchased"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM public.create_notification(
    NEW.user_id,
    'Forfait activé',
    format('Votre forfait de %s minutes est prêt à être utilisé.', NEW.total_minutes),
    'bundle',
    jsonb_build_object('bundle_id', NEW.id, 'total_minutes', NEW.total_minutes)
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_bundle_purchased"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_payout_status"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    PERFORM public.create_notification(
      NEW.requested_by,
      'Payout reçu',
      format('Votre payout de %s XAF a été envoyé.', NEW.net_xaf),
      'wallet',
      jsonb_build_object('payout_id', NEW.id, 'net_xaf', NEW.net_xaf)
    );
  ELSIF NEW.status = 'failed' AND OLD.status <> 'failed' THEN
    PERFORM public.create_notification(
      NEW.requested_by,
      'Payout échoué',
      format('Votre payout de %s XAF a échoué. Le montant a été remboursé sur votre solde provider.', NEW.amount_xaf),
      'wallet',
      jsonb_build_object('payout_id', NEW.id, 'reason', NEW.error_message)
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_payout_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_wallet_tx_update"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NEW.status = 'confirmed' AND OLD.status <> 'confirmed' THEN
    IF NEW.type = 'recharge' THEN
      PERFORM public.create_notification(
        NEW.user_id,
        'Recharge confirmée',
        format('%s XAF ont été ajoutés à votre wallet.', NEW.net_xaf),
        'wallet',
        jsonb_build_object('transaction_id', NEW.id, 'amount_xaf', NEW.net_xaf)
      );
    ELSIF NEW.type = 'debit' THEN
      PERFORM public.create_notification(
        NEW.user_id,
        'Paiement effectué',
        format('%s XAF débités du wallet.', NEW.amount_xaf),
        'wallet',
        jsonb_build_object('transaction_id', NEW.id, 'amount_xaf', NEW.amount_xaf)
      );
    END IF;
  ELSIF NEW.status = 'failed' AND OLD.status <> 'failed' THEN
    PERFORM public.create_notification(
      NEW.user_id,
      'Transaction échouée',
      CASE
        WHEN NEW.type = 'recharge' THEN 'Votre recharge n''a pas pu être validée. Aucun montant n''a été débité.'
        ELSE 'Votre transaction n''a pas pu être traitée.'
      END,
      'wallet',
      jsonb_build_object('transaction_id', NEW.id, 'type', NEW.type)
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."notify_wallet_tx_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_immutable_profile_changes"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  -- If fields were already set, prevent changes
  IF OLD.full_name IS NOT NULL AND NEW.full_name IS DISTINCT FROM OLD.full_name THEN
    RAISE EXCEPTION 'full_name cannot be changed once set';
  END IF;
  IF OLD.gender IS NOT NULL AND NEW.gender IS DISTINCT FROM OLD.gender THEN
    RAISE EXCEPTION 'gender cannot be changed once set';
  END IF;
  IF OLD.date_of_birth IS NOT NULL AND NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth THEN
    RAISE EXCEPTION 'date_of_birth cannot be changed once set';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."prevent_immutable_profile_changes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."send_push_url"() RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    AS $$
  SELECT 'https://ufdzcxycgprgvigyotnk.supabase.co/functions/v1/send-push'
$$;


ALTER FUNCTION "public"."send_push_url"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_referral_code_on_profile"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  IF NEW.referral_code IS NULL THEN
    NEW.referral_code := public.generate_referral_code();
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_referral_code_on_profile"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."touch_payout_requests"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;


ALTER FUNCTION "public"."touch_payout_requests"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) RETURNS json
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  sender UUID := auth.uid();
  sender_remaining INT;
  receiver_exists INT;
BEGIN
  IF sender IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF _to_user = sender THEN
    RAISE EXCEPTION 'Cannot send a gift to yourself';
  END IF;
  IF _minutes IS NULL OR _minutes <= 0 OR _minutes > 240 THEN
    RAISE EXCEPTION 'Invalid amount (must be 1-240 minutes)';
  END IF;

  SELECT COUNT(*) INTO receiver_exists FROM public.profiles WHERE id = _to_user;
  IF receiver_exists = 0 THEN
    RAISE EXCEPTION 'Recipient not found';
  END IF;

  -- Sum sender's available gift minutes
  SELECT COALESCE(SUM(minutes_remaining), 0) INTO sender_remaining
    FROM public.gift_credits
    WHERE user_id = sender
      AND minutes_remaining > 0
      AND (expires_at IS NULL OR expires_at > now())
      AND exhausted_at IS NULL;

  IF sender_remaining < _minutes THEN
    RAISE EXCEPTION 'Insufficient gift minutes (available: %)', sender_remaining;
  END IF;

  -- Consume from oldest first
  WITH ordered AS (
    SELECT id, minutes_remaining,
           SUM(minutes_remaining) OVER (ORDER BY granted_at) AS running
    FROM public.gift_credits
    WHERE user_id = sender
      AND minutes_remaining > 0
      AND (expires_at IS NULL OR expires_at > now())
      AND exhausted_at IS NULL
  ), to_consume AS (
    SELECT id,
      LEAST(
        minutes_remaining,
        GREATEST(0, _minutes - COALESCE(LAG(running) OVER (ORDER BY id), 0))
      ) AS consume
    FROM ordered
    WHERE running - minutes_remaining < _minutes
  )
  UPDATE public.gift_credits g
    SET minutes_remaining = minutes_remaining - tc.consume,
        exhausted_at = CASE WHEN minutes_remaining - tc.consume <= 0 THEN now() ELSE exhausted_at END
    FROM to_consume tc
    WHERE g.id = tc.id;

  -- Credit recipient
  INSERT INTO public.gift_credits (user_id, type, minutes_total, minutes_remaining, expires_at)
    VALUES (_to_user, 'referral', _minutes, _minutes, now() + interval '30 days');

  -- In-app notification for recipient
  PERFORM public.create_notification(
    _to_user,
    'Cadeau reçu',
    format('%s minutes de Wi-Fi vous ont été offertes.', _minutes),
    'promo',
    jsonb_build_object('from_user_id', sender, 'minutes', _minutes)
  );

  RETURN json_build_object(
    'sender', sender,
    'recipient', _to_user,
    'minutes', _minutes,
    'sender_remaining', sender_remaining - _minutes
  );
END;
$$;


ALTER FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_updated_at"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."access_points" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "provider_id" "uuid" NOT NULL,
    "zone_label" "text" NOT NULL,
    "location" "text" NOT NULL,
    "latitude" double precision,
    "longitude" double precision,
    "ssid" "text",
    "bssid" "text",
    "propagation_radius_m" integer DEFAULT 100,
    "router_ip" "text",
    "router_type" "text",
    "router_user_encrypted" "text",
    "router_pass_encrypted" "text",
    "speed_profile_name" "text",
    "status" "public"."ap_status" DEFAULT 'offline'::"public"."ap_status" NOT NULL,
    "avg_rating" numeric(3,2) DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "wg_public_key" "text",
    "wg_private_key_encrypted" "text",
    "tunnel_ip" "text",
    "tunnel_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "tunnel_last_seen" timestamp with time zone,
    CONSTRAINT "access_points_tunnel_status_check" CHECK (("tunnel_status" = ANY (ARRAY['pending'::"text", 'connected'::"text", 'disconnected'::"text"])))
);

ALTER TABLE ONLY "public"."access_points" REPLICA IDENTITY FULL;


ALTER TABLE "public"."access_points" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "admin_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "target_type" "text" NOT NULL,
    "target_id" "uuid",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."admin_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."ap_health_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ap_id" "uuid" NOT NULL,
    "latency_ms" integer,
    "status" "public"."ap_health_status" NOT NULL,
    "checked_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."ap_health_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."bundles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "duration" integer NOT NULL,
    "duration_unit" "text" DEFAULT 'Hours'::"text" NOT NULL,
    "price" integer NOT NULL,
    "currency" "text" DEFAULT 'XAF'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "speed_profile_name" "text",
    "is_active" boolean DEFAULT true,
    "session_type" "public"."session_type" DEFAULT 'paid'::"public"."session_type",
    CONSTRAINT "bundles_duration_unit_check" CHECK (("duration_unit" = ANY (ARRAY['Hours'::"text", 'Days'::"text", 'Weeks'::"text"])))
);


ALTER TABLE "public"."bundles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."device_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "fcm_token" "text" NOT NULL,
    "platform" "public"."device_platform" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."device_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gift_credits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "type" "public"."gift_credit_type" NOT NULL,
    "minutes_total" integer NOT NULL,
    "minutes_remaining" integer NOT NULL,
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "exhausted_at" timestamp with time zone
);


ALTER TABLE "public"."gift_credits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text" NOT NULL,
    "category" "public"."notification_category" DEFAULT 'system'::"public"."notification_category" NOT NULL,
    "data" "jsonb" DEFAULT '{}'::"jsonb",
    "read_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payout_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "provider_id" "uuid" NOT NULL,
    "requested_by" "uuid" NOT NULL,
    "amount_xaf" bigint NOT NULL,
    "fee_xaf" bigint DEFAULT 0 NOT NULL,
    "net_xaf" bigint NOT NULL,
    "method" "text" NOT NULL,
    "phone_number" "text",
    "status" "public"."payout_status" DEFAULT 'pending'::"public"."payout_status" NOT NULL,
    "reference" "text" NOT NULL,
    "aggregator_ref" "text",
    "error_message" "text",
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "payout_requests_amount_xaf_check" CHECK (("amount_xaf" > 0)),
    CONSTRAINT "payout_requests_method_check" CHECK (("method" = ANY (ARRAY['momo'::"text", 'om'::"text", 'bank'::"text"])))
);


ALTER TABLE "public"."payout_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "phone" "text",
    "address" "text",
    "company" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "gender" "text",
    "date_of_birth" "date",
    "terms_agreed_at" timestamp with time zone,
    "wallet_balance_xaf" bigint DEFAULT 0,
    "referral_code" character(8),
    "referred_by" "uuid",
    "first_trial_used_at" timestamp with time zone,
    "last_monthly_gift_at" timestamp with time zone,
    CONSTRAINT "profiles_gender_check" CHECK (("gender" = ANY (ARRAY['male'::"text", 'female'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."provider_earnings_ledger" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "segment_id" "uuid" NOT NULL,
    "bundle_id" "uuid",
    "ap_id" "uuid",
    "provider_id" "uuid" NOT NULL,
    "time_used_minutes" integer NOT NULL,
    "plan_price_xaf" bigint NOT NULL,
    "time_ratio" numeric(8,6) NOT NULL,
    "gross_xaf" bigint NOT NULL,
    "platform_fee_xaf" bigint NOT NULL,
    "net_xaf" bigint NOT NULL,
    "allocated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."provider_earnings_ledger" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."provider_wallets" (
    "provider_id" "uuid" NOT NULL,
    "balance_xaf" bigint DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."provider_wallets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."providers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "business_name" "text" NOT NULL,
    "phone" "text",
    "kyc_status" "public"."kyc_status" DEFAULT 'pending'::"public"."kyc_status" NOT NULL,
    "approved_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."providers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."referral_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "referrer_id" "uuid" NOT NULL,
    "referred_id" "uuid" NOT NULL,
    "event_type" "public"."referral_event_type" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."referral_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."routers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "zone_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "username" "text" NOT NULL,
    "password" "text" NOT NULL,
    "status" "text" DEFAULT 'Offline'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "routers_status_check" CHECK (("status" = ANY (ARRAY['Online'::"text", 'Offline'::"text"])))
);


ALTER TABLE "public"."routers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."session_segments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "bundle_id" "uuid" NOT NULL,
    "ap_id" "uuid",
    "user_id" "uuid" NOT NULL,
    "mac_address" "text",
    "ios_token" "text",
    "status" "public"."segment_status" DEFAULT 'active'::"public"."segment_status" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "scheduled_end" timestamp with time zone,
    "ended_at" timestamp with time zone,
    "time_used_minutes" integer DEFAULT 0,
    "mikrotik_user_name" "text"
);


ALTER TABLE "public"."session_segments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "zone_id" "uuid",
    "bundle_id" "uuid",
    "user_name" "text" NOT NULL,
    "zone_name" "text" NOT NULL,
    "bundle_name" "text" NOT NULL,
    "amount" integer NOT NULL,
    "currency" "text" DEFAULT 'XAF'::"text" NOT NULL,
    "type" "text" DEFAULT 'credit'::"text" NOT NULL,
    "status" "text" DEFAULT 'Pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "transactions_status_check" CHECK (("status" = ANY (ARRAY['Completed'::"text", 'Pending'::"text", 'Failed'::"text"]))),
    CONSTRAINT "transactions_type_check" CHECK (("type" = ANY (ARRAY['credit'::"text", 'withdrawal'::"text"])))
);


ALTER TABLE "public"."transactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tunnel_ip_assignments" (
    "ip" "text" NOT NULL,
    "ap_id" "uuid",
    "assigned_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."tunnel_ip_assignments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_bundles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "plan_id" "uuid",
    "session_type" "public"."session_type" DEFAULT 'paid'::"public"."session_type" NOT NULL,
    "total_minutes" integer NOT NULL,
    "status" "public"."bundle_status" DEFAULT 'active'::"public"."bundle_status" NOT NULL,
    "purchased_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "idempotency_key" "text"
);


ALTER TABLE "public"."user_bundles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_roles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."app_role" NOT NULL
);


ALTER TABLE "public"."user_roles" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."v_provider_earnings_summary" WITH ("security_invoker"='on') AS
 SELECT "p"."id" AS "provider_id",
    "p"."business_name",
    "p"."user_id",
    "count"("pel"."id") AS "total_segments",
    COALESCE("sum"("pel"."gross_xaf"), (0)::numeric) AS "total_gross_xaf",
    COALESCE("sum"("pel"."platform_fee_xaf"), (0)::numeric) AS "total_fees_xaf",
    COALESCE("sum"("pel"."net_xaf"), (0)::numeric) AS "total_net_xaf",
    COALESCE("pw"."balance_xaf", (0)::bigint) AS "current_balance_xaf"
   FROM (("public"."providers" "p"
     LEFT JOIN "public"."provider_earnings_ledger" "pel" ON (("pel"."provider_id" = "p"."id")))
     LEFT JOIN "public"."provider_wallets" "pw" ON (("pw"."provider_id" = "p"."id")))
  GROUP BY "p"."id", "p"."business_name", "p"."user_id", "pw"."balance_xaf";


ALTER VIEW "public"."v_provider_earnings_summary" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."v_sessions_by_zone" WITH ("security_invoker"='on') AS
 SELECT "ap"."zone_label",
    "ap"."id" AS "ap_id",
    "count"("ss"."id") AS "total_sessions",
    "count"("ss"."id") FILTER (WHERE ("ss"."status" = 'active'::"public"."segment_status")) AS "active_sessions",
    COALESCE("sum"("ss"."time_used_minutes"), (0)::bigint) AS "total_minutes_used"
   FROM ("public"."access_points" "ap"
     LEFT JOIN "public"."session_segments" "ss" ON (("ss"."ap_id" = "ap"."id")))
  GROUP BY "ap"."zone_label", "ap"."id";


ALTER VIEW "public"."v_sessions_by_zone" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."wallet_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "type" "public"."wallet_tx_type" NOT NULL,
    "amount_xaf" bigint NOT NULL,
    "fee_xaf" bigint DEFAULT 0,
    "net_xaf" bigint NOT NULL,
    "reference" "text" NOT NULL,
    "aggregator_ref" "text",
    "status" "public"."wallet_tx_status" DEFAULT 'pending'::"public"."wallet_tx_status" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."wallet_transactions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."wallet_transactions"."aggregator_ref" IS 'Payment aggregator transaction ID (Netwallet TransactionId)';



CREATE TABLE IF NOT EXISTS "public"."wifi_zones" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_id" "uuid",
    "name" "text" NOT NULL,
    "location" "text" NOT NULL,
    "radius" integer DEFAULT 100 NOT NULL,
    "bandwidth" integer DEFAULT 300 NOT NULL,
    "status" "text" DEFAULT 'Active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "wifi_zones_status_check" CHECK (("status" = ANY (ARRAY['Active'::"text", 'Inactive'::"text"])))
);


ALTER TABLE "public"."wifi_zones" OWNER TO "postgres";


ALTER TABLE ONLY "public"."access_points"
    ADD CONSTRAINT "access_points_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."admin_audit_log"
    ADD CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ap_health_log"
    ADD CONSTRAINT "ap_health_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."bundles"
    ADD CONSTRAINT "bundles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_user_id_fcm_token_key" UNIQUE ("user_id", "fcm_token");



ALTER TABLE ONLY "public"."gift_credits"
    ADD CONSTRAINT "gift_credits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payout_requests"
    ADD CONSTRAINT "payout_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payout_requests"
    ADD CONSTRAINT "payout_requests_reference_key" UNIQUE ("reference");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_referral_code_key" UNIQUE ("referral_code");



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_segment_id_key" UNIQUE ("segment_id");



ALTER TABLE ONLY "public"."provider_wallets"
    ADD CONSTRAINT "provider_wallets_pkey" PRIMARY KEY ("provider_id");



ALTER TABLE ONLY "public"."providers"
    ADD CONSTRAINT "providers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."providers"
    ADD CONSTRAINT "providers_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."referral_events"
    ADD CONSTRAINT "referral_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."routers"
    ADD CONSTRAINT "routers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."session_segments"
    ADD CONSTRAINT "session_segments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tunnel_ip_assignments"
    ADD CONSTRAINT "tunnel_ip_assignments_pkey" PRIMARY KEY ("ip");



ALTER TABLE ONLY "public"."user_bundles"
    ADD CONSTRAINT "user_bundles_idempotency_key_key" UNIQUE ("idempotency_key");



ALTER TABLE ONLY "public"."user_bundles"
    ADD CONSTRAINT "user_bundles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_user_id_role_key" UNIQUE ("user_id", "role");



ALTER TABLE ONLY "public"."wallet_transactions"
    ADD CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."wallet_transactions"
    ADD CONSTRAINT "wallet_transactions_reference_key" UNIQUE ("reference");



ALTER TABLE ONLY "public"."wifi_zones"
    ADD CONSTRAINT "wifi_zones_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_access_points_provider" ON "public"."access_points" USING "btree" ("provider_id");



CREATE INDEX "idx_access_points_status" ON "public"."access_points" USING "btree" ("status");



CREATE INDEX "idx_admin_audit_log_admin" ON "public"."admin_audit_log" USING "btree" ("admin_id");



CREATE INDEX "idx_ap_health_log_ap" ON "public"."ap_health_log" USING "btree" ("ap_id");



CREATE INDEX "idx_gift_credits_user" ON "public"."gift_credits" USING "btree" ("user_id");



CREATE INDEX "idx_notifications_read" ON "public"."notifications" USING "btree" ("read_at") WHERE ("read_at" IS NULL);



CREATE INDEX "idx_notifications_user" ON "public"."notifications" USING "btree" ("user_id");



CREATE INDEX "idx_payout_requests_provider" ON "public"."payout_requests" USING "btree" ("provider_id");



CREATE INDEX "idx_payout_requests_requested_at" ON "public"."payout_requests" USING "btree" ("requested_at" DESC);



CREATE INDEX "idx_payout_requests_status" ON "public"."payout_requests" USING "btree" ("status");



CREATE INDEX "idx_provider_earnings_provider" ON "public"."provider_earnings_ledger" USING "btree" ("provider_id");



CREATE INDEX "idx_session_segments_ap" ON "public"."session_segments" USING "btree" ("ap_id");



CREATE INDEX "idx_session_segments_bundle" ON "public"."session_segments" USING "btree" ("bundle_id");



CREATE INDEX "idx_session_segments_status" ON "public"."session_segments" USING "btree" ("status");



CREATE INDEX "idx_session_segments_user" ON "public"."session_segments" USING "btree" ("user_id");



CREATE INDEX "idx_user_bundles_status" ON "public"."user_bundles" USING "btree" ("status");



CREATE INDEX "idx_user_bundles_user" ON "public"."user_bundles" USING "btree" ("user_id");



CREATE INDEX "idx_wallet_transactions_status" ON "public"."wallet_transactions" USING "btree" ("status");



CREATE INDEX "idx_wallet_transactions_user" ON "public"."wallet_transactions" USING "btree" ("user_id");



CREATE OR REPLACE TRIGGER "access_points_updated_at" BEFORE UPDATE ON "public"."access_points" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "ap_freeze_demo" BEFORE UPDATE ON "public"."access_points" FOR EACH ROW EXECUTE FUNCTION "public"."freeze_ap_status_for_demo"();



CREATE OR REPLACE TRIGGER "bundles_updated_at" BEFORE UPDATE ON "public"."bundles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "enforce_immutable_profile_fields" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_immutable_profile_changes"();



CREATE OR REPLACE TRIGGER "notifications_dispatch_push" AFTER INSERT ON "public"."notifications" FOR EACH ROW EXECUTE FUNCTION "public"."dispatch_notification_push"();



CREATE OR REPLACE TRIGGER "payout_requests_updated_at" BEFORE UPDATE ON "public"."payout_requests" FOR EACH ROW EXECUTE FUNCTION "public"."touch_payout_requests"();



CREATE OR REPLACE TRIGGER "payout_status_notify" AFTER UPDATE ON "public"."payout_requests" FOR EACH ROW EXECUTE FUNCTION "public"."notify_payout_status"();



CREATE OR REPLACE TRIGGER "profiles_first_time_gift" AFTER INSERT ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."handle_first_time_gift"();



CREATE OR REPLACE TRIGGER "profiles_handle_referral" AFTER INSERT ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."handle_referral_on_signup"();



CREATE OR REPLACE TRIGGER "profiles_referral_code" BEFORE INSERT ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."set_referral_code_on_profile"();



CREATE OR REPLACE TRIGGER "profiles_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "providers_updated_at" BEFORE UPDATE ON "public"."providers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "routers_updated_at" BEFORE UPDATE ON "public"."routers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "user_bundle_exhausted_notify" AFTER UPDATE ON "public"."user_bundles" FOR EACH ROW EXECUTE FUNCTION "public"."notify_bundle_exhausted"();



CREATE OR REPLACE TRIGGER "user_bundle_notify" AFTER INSERT ON "public"."user_bundles" FOR EACH ROW EXECUTE FUNCTION "public"."notify_bundle_purchased"();



CREATE OR REPLACE TRIGGER "wallet_tx_notify" AFTER UPDATE ON "public"."wallet_transactions" FOR EACH ROW EXECUTE FUNCTION "public"."notify_wallet_tx_update"();



CREATE OR REPLACE TRIGGER "wifi_zones_updated_at" BEFORE UPDATE ON "public"."wifi_zones" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



ALTER TABLE ONLY "public"."access_points"
    ADD CONSTRAINT "access_points_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."admin_audit_log"
    ADD CONSTRAINT "admin_audit_log_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."ap_health_log"
    ADD CONSTRAINT "ap_health_log_ap_id_fkey" FOREIGN KEY ("ap_id") REFERENCES "public"."access_points"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."device_tokens"
    ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gift_credits"
    ADD CONSTRAINT "gift_credits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payout_requests"
    ADD CONSTRAINT "payout_requests_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payout_requests"
    ADD CONSTRAINT "payout_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_referred_by_fkey" FOREIGN KEY ("referred_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_ap_id_fkey" FOREIGN KEY ("ap_id") REFERENCES "public"."access_points"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "public"."user_bundles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."provider_earnings_ledger"
    ADD CONSTRAINT "provider_earnings_ledger_segment_id_fkey" FOREIGN KEY ("segment_id") REFERENCES "public"."session_segments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."provider_wallets"
    ADD CONSTRAINT "provider_wallets_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."providers"
    ADD CONSTRAINT "providers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."referral_events"
    ADD CONSTRAINT "referral_events_referred_id_fkey" FOREIGN KEY ("referred_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."referral_events"
    ADD CONSTRAINT "referral_events_referrer_id_fkey" FOREIGN KEY ("referrer_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."routers"
    ADD CONSTRAINT "routers_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "public"."wifi_zones"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."session_segments"
    ADD CONSTRAINT "session_segments_ap_id_fkey" FOREIGN KEY ("ap_id") REFERENCES "public"."access_points"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."session_segments"
    ADD CONSTRAINT "session_segments_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "public"."user_bundles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."session_segments"
    ADD CONSTRAINT "session_segments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."transactions"
    ADD CONSTRAINT "transactions_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "public"."wifi_zones"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tunnel_ip_assignments"
    ADD CONSTRAINT "tunnel_ip_assignments_ap_id_fkey" FOREIGN KEY ("ap_id") REFERENCES "public"."access_points"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."user_bundles"
    ADD CONSTRAINT "user_bundles_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."bundles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."user_bundles"
    ADD CONSTRAINT "user_bundles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_roles"
    ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wallet_transactions"
    ADD CONSTRAINT "wallet_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."wifi_zones"
    ADD CONSTRAINT "wifi_zones_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



CREATE POLICY "Admins can delete roles" ON "public"."user_roles" FOR DELETE TO "authenticated" USING (("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role") AND (("role" <> 'admin'::"public"."app_role") OR ("auth"."uid"() = '651e7cfc-84a5-4211-9022-d1ea7b9b6bd5'::"uuid"))));



CREATE POLICY "Admins can insert roles" ON "public"."user_roles" FOR INSERT TO "authenticated" WITH CHECK (("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role") AND (("role" <> 'admin'::"public"."app_role") OR ("auth"."uid"() = '651e7cfc-84a5-4211-9022-d1ea7b9b6bd5'::"uuid"))));



CREATE POLICY "Admins can manage all routers" ON "public"."routers" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins can manage all transactions" ON "public"."transactions" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins can manage all zones" ON "public"."wifi_zones" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins can manage bundles" ON "public"."bundles" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins can update roles" ON "public"."user_roles" FOR UPDATE TO "authenticated" USING (("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role") AND (("role" <> 'admin'::"public"."app_role") OR ("auth"."uid"() = '651e7cfc-84a5-4211-9022-d1ea7b9b6bd5'::"uuid")))) WITH CHECK (("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role") AND (("role" <> 'admin'::"public"."app_role") OR ("auth"."uid"() = '651e7cfc-84a5-4211-9022-d1ea7b9b6bd5'::"uuid"))));



CREATE POLICY "Admins can view all profiles" ON "public"."profiles" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins can view all roles" ON "public"."user_roles" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins insert audit log" ON "public"."admin_audit_log" FOR INSERT TO "authenticated" WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins insert provider wallets" ON "public"."provider_wallets" FOR INSERT TO "authenticated" WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all APs" ON "public"."access_points" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all bundles" ON "public"."user_bundles" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all notifications" ON "public"."notifications" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all payouts" ON "public"."payout_requests" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all providers" ON "public"."providers" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all segments" ON "public"."session_segments" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage all wallet txns" ON "public"."wallet_transactions" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins manage gift credits" ON "public"."gift_credits" TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role")) WITH CHECK ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins update provider wallets" ON "public"."provider_wallets" FOR UPDATE TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins view AP health" ON "public"."ap_health_log" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins view all earnings" ON "public"."provider_earnings_ledger" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins view all provider wallets" ON "public"."provider_wallets" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins view all referrals" ON "public"."referral_events" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Admins view audit log" ON "public"."admin_audit_log" FOR SELECT TO "authenticated" USING ("public"."has_role"("auth"."uid"(), 'admin'::"public"."app_role"));



CREATE POLICY "Authenticated can view active APs" ON "public"."access_points" FOR SELECT TO "authenticated" USING (("status" = 'online'::"public"."ap_status"));



CREATE POLICY "Authenticated can view bundles" ON "public"."bundles" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Owners can insert own zones" ON "public"."wifi_zones" FOR INSERT TO "authenticated" WITH CHECK (("owner_id" = "auth"."uid"()));



CREATE POLICY "Owners can insert routers in own zones" ON "public"."routers" FOR INSERT TO "authenticated" WITH CHECK (("zone_id" IN ( SELECT "wifi_zones"."id"
   FROM "public"."wifi_zones"
  WHERE ("wifi_zones"."owner_id" = "auth"."uid"()))));



CREATE POLICY "Owners can update own zones" ON "public"."wifi_zones" FOR UPDATE TO "authenticated" USING (("owner_id" = "auth"."uid"())) WITH CHECK (("owner_id" = "auth"."uid"()));



CREATE POLICY "Owners can view own routers" ON "public"."routers" FOR SELECT TO "authenticated" USING (("zone_id" IN ( SELECT "wifi_zones"."id"
   FROM "public"."wifi_zones"
  WHERE ("wifi_zones"."owner_id" = "auth"."uid"()))));



CREATE POLICY "Owners can view own zone transactions" ON "public"."transactions" FOR SELECT TO "authenticated" USING (("zone_id" IN ( SELECT "wifi_zones"."id"
   FROM "public"."wifi_zones"
  WHERE ("wifi_zones"."owner_id" = "auth"."uid"()))));



CREATE POLICY "Owners can view own zones" ON "public"."wifi_zones" FOR SELECT TO "authenticated" USING (("owner_id" = "auth"."uid"()));



CREATE POLICY "Providers manage own APs" ON "public"."access_points" TO "authenticated" USING (("provider_id" IN ( SELECT "providers"."id"
   FROM "public"."providers"
  WHERE ("providers"."user_id" = "auth"."uid"())))) WITH CHECK (("provider_id" IN ( SELECT "providers"."id"
   FROM "public"."providers"
  WHERE ("providers"."user_id" = "auth"."uid"()))));



CREATE POLICY "Providers view own AP health" ON "public"."ap_health_log" FOR SELECT TO "authenticated" USING (("ap_id" IN ( SELECT "access_points"."id"
   FROM "public"."access_points"
  WHERE ("access_points"."provider_id" IN ( SELECT "providers"."id"
           FROM "public"."providers"
          WHERE ("providers"."user_id" = "auth"."uid"()))))));



CREATE POLICY "Providers view own earnings" ON "public"."provider_earnings_ledger" FOR SELECT TO "authenticated" USING (("provider_id" IN ( SELECT "providers"."id"
   FROM "public"."providers"
  WHERE ("providers"."user_id" = "auth"."uid"()))));



CREATE POLICY "Providers view own payouts" ON "public"."payout_requests" FOR SELECT TO "authenticated" USING (("provider_id" IN ( SELECT "providers"."id"
   FROM "public"."providers"
  WHERE ("providers"."user_id" = "auth"."uid"()))));



CREATE POLICY "Providers view own record" ON "public"."providers" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Providers view own wallet" ON "public"."provider_wallets" FOR SELECT TO "authenticated" USING (("provider_id" IN ( SELECT "providers"."id"
   FROM "public"."providers"
  WHERE ("providers"."user_id" = "auth"."uid"()))));



CREATE POLICY "Providers view segments on own APs" ON "public"."session_segments" FOR SELECT TO "authenticated" USING (("ap_id" IN ( SELECT "access_points"."id"
   FROM "public"."access_points"
  WHERE ("access_points"."provider_id" IN ( SELECT "providers"."id"
           FROM "public"."providers"
          WHERE ("providers"."user_id" = "auth"."uid"()))))));



CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE TO "authenticated" USING (("id" = "auth"."uid"())) WITH CHECK (("id" = "auth"."uid"()));



CREATE POLICY "Users can view own profile" ON "public"."profiles" FOR SELECT TO "authenticated" USING (("id" = "auth"."uid"()));



CREATE POLICY "Users can view own role" ON "public"."user_roles" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users manage own notifications" ON "public"."notifications" TO "authenticated" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Users manage own tokens" ON "public"."device_tokens" TO "authenticated" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Users view own bundles" ON "public"."user_bundles" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users view own gift credits" ON "public"."gift_credits" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users view own referrals" ON "public"."referral_events" FOR SELECT TO "authenticated" USING ((("referrer_id" = "auth"."uid"()) OR ("referred_id" = "auth"."uid"())));



CREATE POLICY "Users view own segments" ON "public"."session_segments" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users view own wallet txns" ON "public"."wallet_transactions" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."access_points" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_audit_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ap_health_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."bundles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."device_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gift_credits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payout_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."provider_earnings_ledger" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."provider_wallets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."providers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."referral_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."routers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_role full access" ON "public"."tunnel_ip_assignments" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."session_segments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."transactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tunnel_ip_assignments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_bundles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_roles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wallet_transactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."wifi_zones" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";






ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."access_points";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."bundles";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."profiles";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."routers";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."transactions";



ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."wifi_zones";






GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";

























































































































































REVOKE ALL ON FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category", "_data" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category", "_data" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category", "_data" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_notification"("_user_id" "uuid", "_title" "text", "_body" "text", "_category" "public"."notification_category", "_data" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."dispatch_notification_push"() TO "anon";
GRANT ALL ON FUNCTION "public"."dispatch_notification_push"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."dispatch_notification_push"() TO "service_role";



GRANT ALL ON FUNCTION "public"."freeze_ap_status_for_demo"() TO "anon";
GRANT ALL ON FUNCTION "public"."freeze_ap_status_for_demo"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."freeze_ap_status_for_demo"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_referral_code"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_referral_code"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_referral_code"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_dashboard_stats"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_dashboard_stats"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_dashboard_stats"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_dashboard_stats"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_user_role"("_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_user_role"("_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_role"("_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."grant_monthly_gifts"("_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."grant_monthly_gifts"("_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."grant_monthly_gifts"("_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."grant_monthly_gifts"("_minutes" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_first_time_gift"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_first_time_gift"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_first_time_gift"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_referral_on_signup"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_referral_on_signup"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_referral_on_signup"() TO "service_role";



GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "anon";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_role"("_user_id" "uuid", "_role" "public"."app_role") TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_bundle_exhausted"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_bundle_exhausted"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_bundle_exhausted"() TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_bundle_purchased"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_bundle_purchased"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_bundle_purchased"() TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_payout_status"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_payout_status"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_payout_status"() TO "service_role";



GRANT ALL ON FUNCTION "public"."notify_wallet_tx_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."notify_wallet_tx_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."notify_wallet_tx_update"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_immutable_profile_changes"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_immutable_profile_changes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_immutable_profile_changes"() TO "service_role";



GRANT ALL ON FUNCTION "public"."send_push_url"() TO "anon";
GRANT ALL ON FUNCTION "public"."send_push_url"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."send_push_url"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_referral_code_on_profile"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_referral_code_on_profile"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_referral_code_on_profile"() TO "service_role";



GRANT ALL ON FUNCTION "public"."touch_payout_requests"() TO "anon";
GRANT ALL ON FUNCTION "public"."touch_payout_requests"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."touch_payout_requests"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."transfer_gift_minutes"("_to_user" "uuid", "_minutes" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "service_role";


















GRANT ALL ON TABLE "public"."access_points" TO "anon";
GRANT ALL ON TABLE "public"."access_points" TO "authenticated";
GRANT ALL ON TABLE "public"."access_points" TO "service_role";



GRANT ALL ON TABLE "public"."admin_audit_log" TO "anon";
GRANT ALL ON TABLE "public"."admin_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_audit_log" TO "service_role";



GRANT ALL ON TABLE "public"."ap_health_log" TO "anon";
GRANT ALL ON TABLE "public"."ap_health_log" TO "authenticated";
GRANT ALL ON TABLE "public"."ap_health_log" TO "service_role";



GRANT ALL ON TABLE "public"."bundles" TO "anon";
GRANT ALL ON TABLE "public"."bundles" TO "authenticated";
GRANT ALL ON TABLE "public"."bundles" TO "service_role";



GRANT ALL ON TABLE "public"."device_tokens" TO "anon";
GRANT ALL ON TABLE "public"."device_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."device_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."gift_credits" TO "anon";
GRANT ALL ON TABLE "public"."gift_credits" TO "authenticated";
GRANT ALL ON TABLE "public"."gift_credits" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."payout_requests" TO "anon";
GRANT ALL ON TABLE "public"."payout_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."payout_requests" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."provider_earnings_ledger" TO "anon";
GRANT ALL ON TABLE "public"."provider_earnings_ledger" TO "authenticated";
GRANT ALL ON TABLE "public"."provider_earnings_ledger" TO "service_role";



GRANT ALL ON TABLE "public"."provider_wallets" TO "anon";
GRANT ALL ON TABLE "public"."provider_wallets" TO "authenticated";
GRANT ALL ON TABLE "public"."provider_wallets" TO "service_role";



GRANT ALL ON TABLE "public"."providers" TO "anon";
GRANT ALL ON TABLE "public"."providers" TO "authenticated";
GRANT ALL ON TABLE "public"."providers" TO "service_role";



GRANT ALL ON TABLE "public"."referral_events" TO "anon";
GRANT ALL ON TABLE "public"."referral_events" TO "authenticated";
GRANT ALL ON TABLE "public"."referral_events" TO "service_role";



GRANT ALL ON TABLE "public"."routers" TO "anon";
GRANT ALL ON TABLE "public"."routers" TO "authenticated";
GRANT ALL ON TABLE "public"."routers" TO "service_role";



GRANT ALL ON TABLE "public"."session_segments" TO "anon";
GRANT ALL ON TABLE "public"."session_segments" TO "authenticated";
GRANT ALL ON TABLE "public"."session_segments" TO "service_role";



GRANT ALL ON TABLE "public"."transactions" TO "anon";
GRANT ALL ON TABLE "public"."transactions" TO "authenticated";
GRANT ALL ON TABLE "public"."transactions" TO "service_role";



GRANT ALL ON TABLE "public"."tunnel_ip_assignments" TO "anon";
GRANT ALL ON TABLE "public"."tunnel_ip_assignments" TO "authenticated";
GRANT ALL ON TABLE "public"."tunnel_ip_assignments" TO "service_role";



GRANT ALL ON TABLE "public"."user_bundles" TO "anon";
GRANT ALL ON TABLE "public"."user_bundles" TO "authenticated";
GRANT ALL ON TABLE "public"."user_bundles" TO "service_role";



GRANT ALL ON TABLE "public"."user_roles" TO "anon";
GRANT ALL ON TABLE "public"."user_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."user_roles" TO "service_role";



GRANT ALL ON TABLE "public"."v_provider_earnings_summary" TO "anon";
GRANT ALL ON TABLE "public"."v_provider_earnings_summary" TO "authenticated";
GRANT ALL ON TABLE "public"."v_provider_earnings_summary" TO "service_role";



GRANT ALL ON TABLE "public"."v_sessions_by_zone" TO "anon";
GRANT ALL ON TABLE "public"."v_sessions_by_zone" TO "authenticated";
GRANT ALL ON TABLE "public"."v_sessions_by_zone" TO "service_role";



GRANT ALL ON TABLE "public"."wallet_transactions" TO "anon";
GRANT ALL ON TABLE "public"."wallet_transactions" TO "authenticated";
GRANT ALL ON TABLE "public"."wallet_transactions" TO "service_role";



GRANT ALL ON TABLE "public"."wifi_zones" TO "anon";
GRANT ALL ON TABLE "public"."wifi_zones" TO "authenticated";
GRANT ALL ON TABLE "public"."wifi_zones" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


  create policy "Anyone can view avatars"
  on "storage"."objects"
  as permissive
  for select
  to public
using ((bucket_id = 'avatars'::text));



  create policy "Authenticated users can upload their own avatar"
  on "storage"."objects"
  as permissive
  for insert
  to authenticated
with check (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));



  create policy "Users can delete their own avatar"
  on "storage"."objects"
  as permissive
  for delete
  to authenticated
using (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));



  create policy "Users can update their own avatar"
  on "storage"."objects"
  as permissive
  for update
  to authenticated
using (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
