<?php
/**
 * Plugin Name: LCS Roster CSV (Lantern Forms)
 * Description: Builds a tenant CSV from the Lantern Forms roster (lcsforms.lanterncommunity.org) every 10 minutes and points chosen Gravity Forms at it instead of the Excel-fed Tenant_List.csv.
 * Version:     1.1.0
 * Author:      Collin Falkowski
 * Requires PHP: 7.4
 *
 * How it works
 * ─────────────
 * 1. Every 10 minutes (WP-Cron) it reads each site's active residents from the
 *    Lantern Forms API and writes wp-content/uploads/CSVs/Tenant_List_LanternForms.csv
 *    in exactly the old Tenant_List.csv shape: Property,Unit,Tenant,High Acuity.
 *    Property is the site's legal-entity name ("Amber Hall LP", "Mi Casa HDFC"),
 *    because that is what the Basic Info fields, form 35's picker and every
 *    downstream Power Automate flow key on.
 * 2. Resident rosters are never served as plain files. A .htaccess block in
 *    uploads/CSVs denies every Tenant_List* file (rewritten on each sync), and
 *    forms read the roster from admin-ajax.php?action=lcs_roster_csv&form=<id>
 *    instead. As a form renders, any markup that points at Tenant_List.csv or
 *    Tenant_List_LanternForms.csv is rewritten to that address: the Basic Info
 *    fields' data-csv-url, CSV Dropdown fields, and the scripts in forms 26 and
 *    35 that join '/wp-content/uploads/CSVs' and a file name.
 * 3. The endpoint picks the file per form (the Lantern Forms roster for the forms
 *    listed in settings, the Excel-fed Tenant_List.csv for the rest) and sends
 *    only what that form uses: site names alone to a form with no tenant or room
 *    field, and the High Acuity column only to a form whose own code reads it.
 *    A form behind a password (Lantern Gravity Forms Password) or a sign-in gets
 *    resident names only after the visitor has unlocked or signed in.
 *
 * Safety: a sync that fails part-way, or that would shrink the roster by more
 * than half, leaves the last good file in place. Until a first good sync has
 * written the file, every form is served the Excel-fed file.
 *
 * Settings: Tools → Lantern roster CSV. REST (admins only): GET lcs-roster-csv/v1/status,
 * POST lcs-roster-csv/v1/sync, POST lcs-roster-csv/v1/config.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'LCS_ROSTER_CSV_VERSION', '1.1.0' );
define( 'LCS_ROSTER_CSV_OPTION', 'lcs_roster_csv_settings' );
define( 'LCS_ROSTER_CSV_STATUS', 'lcs_roster_csv_status' );
define( 'LCS_ROSTER_CSV_HOOK', 'lcs_roster_csv_sync' );
define( 'LCS_ROSTER_CSV_OLD_FILE', 'Tenant_List.csv' );
define( 'LCS_ROSTER_CSV_FILE', 'Tenant_List_LanternForms.csv' );
define( 'LCS_ROSTER_CSV_AJAX', 'lcs_roster_csv' );
define( 'LCS_ROSTER_CSV_MARKER', 'LCS Roster CSV' );

/**
 * Legal-entity name per Lantern Forms site code. The roster:read API does not
 * return entityName, so this is the fallback; a site missing here is written
 * under its plain name (and the Basic Info dropdown shows it as-is).
 */
function lcs_roster_csv_entity_map() {
	return apply_filters(
		'lcs_roster_csv_entity_map',
		array(
			'amber-hall'       => 'Amber Hall LP',
			'audubon-hall'     => 'Audubon Hall LP',
			'cedar-hall'       => 'City Cedars LP',
			'clover-hall'      => 'Clover Hall LP',
			'euclid-glenmore'  => 'Euclid Glenmore LLC',
			'hudson-bay'       => 'Hudson Bay',
			'hunterfly-trace'  => 'Hunterfly Trace LP',
			'huntersmoon-hall' => 'Huntersmoon LP',
			'jasper-hall'      => 'Jasper LP',
			'laurel-hall'      => 'Laurel Hall',
			'leeward-hall'     => 'Mi Casa HDFC',
			'liberty-plaza'    => 'Liberty Plaza',
			'lindenguild-hall' => 'Lindenguild LP',
			'prospero-hall'    => 'Prospero Hall LP',
			'rockaway-terrace' => 'Rockaway Terrace',
			'rustin-house'     => 'Rustin House LP',
			'savanna-hall'     => 'Savanna Hall LP',
			'schafer-hall'     => 'Schafer Hall LP',
			'silverleaf-hall'  => 'Silverleaf LP',
			'stardom-hall'     => 'Stardom Hall LP',
			'vicinitas-hall'   => 'Vicinitas LP',
		)
	);
}

function lcs_roster_csv_defaults() {
	return array(
		'api_base' => 'https://lcsforms.lanterncommunity.org/api/v1',
		'api_key'  => '',
		// Pantry (16), Metro Card Pickup (30), Metro Card Reconciliation (35),
		// OMNY Pickup (66), OMNY Distribution (68).
		'form_ids' => array( 16, 30, 35, 66, 68 ),
		'enabled'  => true,
	);
}

function lcs_roster_csv_settings() {
	$s = get_option( LCS_ROSTER_CSV_OPTION, array() );
	return array_merge( lcs_roster_csv_defaults(), is_array( $s ) ? $s : array() );
}

function lcs_roster_csv_parse_form_ids( $raw ) {
	if ( is_string( $raw ) ) {
		$raw = preg_split( '/[\s,]+/', $raw );
	}
	$ids = array();
	foreach ( (array) $raw as $v ) {
		$n = (int) $v;
		if ( $n > 0 ) {
			$ids[ $n ] = $n;
		}
	}
	return array_values( $ids );
}

/** Merge a partial update into the settings. A blank api_key keeps the stored one. */
function lcs_roster_csv_save_settings( array $in ) {
	$s = lcs_roster_csv_settings();
	if ( isset( $in['api_base'] ) ) {
		$base = esc_url_raw( trim( (string) $in['api_base'] ) );
		if ( $base && 0 === strpos( $base, 'https://' ) ) {
			$s['api_base'] = untrailingslashit( $base );
		}
	}
	if ( isset( $in['api_key'] ) && '' !== trim( (string) $in['api_key'] ) ) {
		$s['api_key'] = sanitize_text_field( trim( (string) $in['api_key'] ) );
	}
	if ( isset( $in['form_ids'] ) ) {
		$s['form_ids'] = lcs_roster_csv_parse_form_ids( $in['form_ids'] );
	}
	if ( array_key_exists( 'enabled', $in ) ) {
		$s['enabled'] = filter_var( $in['enabled'], FILTER_VALIDATE_BOOLEAN );
	}
	update_option( LCS_ROSTER_CSV_OPTION, $s, false );
	return $s;
}

function lcs_roster_csv_paths() {
	$up  = wp_upload_dir( null, false );
	$dir = trailingslashit( $up['basedir'] ) . 'CSVs';
	return array(
		'dir'  => $dir,
		'file' => $dir . '/' . LCS_ROSTER_CSV_FILE,
		'old'  => $dir . '/' . LCS_ROSTER_CSV_OLD_FILE,
		'url'  => trailingslashit( $up['baseurl'] ) . 'CSVs/' . LCS_ROSTER_CSV_FILE,
	);
}

// ── Keep the files themselves off the web ────────────────────────────────

/** The .htaccess lines that deny every Tenant_List* file in uploads/CSVs. */
function lcs_roster_csv_htaccess_lines() {
	return array(
		'# Resident rosters are only handed out by admin-ajax.php?action=' . LCS_ROSTER_CSV_AJAX . '.',
		'<FilesMatch "(?i)^tenant_list">',
		'<IfModule mod_authz_core.c>',
		'Require all denied',
		'</IfModule>',
		'<IfModule !mod_authz_core.c>',
		'Order allow,deny',
		'Deny from all',
		'</IfModule>',
		'</FilesMatch>',
	);
}

/**
 * Write (or repair) the deny block in uploads/CSVs/.htaccess. Runs on every
 * sync, so a deleted or edited block comes back within 10 minutes. Anything
 * else in the file is left alone.
 * @return bool whether the block is in place
 */
function lcs_roster_csv_protect_dir( $dir ) {
	if ( ! wp_mkdir_p( $dir ) ) {
		return false;
	}
	if ( ! function_exists( 'insert_with_markers' ) ) {
		require_once ABSPATH . 'wp-admin/includes/misc.php';
	}
	return (bool) insert_with_markers( trailingslashit( $dir ) . '.htaccess', LCS_ROSTER_CSV_MARKER, lcs_roster_csv_htaccess_lines() );
}

function lcs_roster_csv_is_protected( $dir ) {
	$file = trailingslashit( $dir ) . '.htaccess';
	return is_readable( $file ) && false !== strpos( (string) file_get_contents( $file ), 'BEGIN ' . LCS_ROSTER_CSV_MARKER );
}

// ── Sync ─────────────────────────────────────────────────────────────────

function lcs_roster_csv_get( $path ) {
	$s   = lcs_roster_csv_settings();
	$res = wp_remote_get(
		rtrim( $s['api_base'], '/' ) . $path,
		array(
			'timeout' => 30,
			'headers' => array(
				'Authorization' => 'Bearer ' . $s['api_key'],
				'Accept'        => 'application/json',
			),
		)
	);
	if ( is_wp_error( $res ) ) {
		return $res;
	}
	$code = (int) wp_remote_retrieve_response_code( $res );
	$body = json_decode( wp_remote_retrieve_body( $res ), true );
	if ( $code >= 400 || null === $body ) {
		$msg = is_array( $body ) && isset( $body['error'] ) ? ( is_string( $body['error'] ) ? $body['error'] : wp_json_encode( $body['error'] ) ) : 'bad response';
		return new WP_Error( 'lcs_roster_csv', sprintf( '%s → HTTP %d: %s', $path, $code, $msg ) );
	}
	return $body;
}

function lcs_roster_csv_line( array $cells ) {
	$out = array();
	foreach ( $cells as $c ) {
		$c = str_replace( array( "\r", "\n" ), ' ', (string) $c );
		$out[] = preg_match( '/[",]/', $c ) || $c !== trim( $c ) ? '"' . str_replace( '"', '""', $c ) . '"' : $c;
	}
	return implode( ',', $out ) . "\n";
}

function lcs_roster_csv_count_rows( $file ) {
	if ( ! is_readable( $file ) ) {
		return 0;
	}
	$text = (string) file_get_contents( $file );
	return max( 0, substr_count( $text, "\n" ) - 1 );
}

/**
 * Pull every site's active residents and rewrite the CSV.
 * @param bool $force Write even if the roster shrank by more than half.
 * @return array status
 */
function lcs_roster_csv_sync( $force = false ) {
	$s      = lcs_roster_csv_settings();
	$paths  = lcs_roster_csv_paths();
	$status = array(
		'at'    => gmdate( 'c' ),
		'ok'    => false,
		'error' => null,
	);
	$prev = get_option( LCS_ROSTER_CSV_STATUS, array() );

	// First, before anything can fail: keep both roster files off the web.
	lcs_roster_csv_protect_dir( $paths['dir'] );

	$fail = function ( $msg ) use ( &$status, $prev ) {
		$status['error'] = $msg;
		// Keep the facts about the last good file visible next to the error.
		foreach ( array( 'last_ok_at', 'rows', 'sites' ) as $k ) {
			if ( isset( $prev[ $k ] ) ) {
				$status[ $k ] = $prev[ $k ];
			}
		}
		update_option( LCS_ROSTER_CSV_STATUS, $status, false );
		return $status;
	};

	if ( '' === $s['api_key'] ) {
		return $fail( 'No API key set (Tools → Lantern roster CSV).' );
	}

	$sites = lcs_roster_csv_get( '/sites' );
	if ( is_wp_error( $sites ) ) {
		return $fail( $sites->get_error_message() );
	}
	if ( ! is_array( $sites ) || ! $sites ) {
		return $fail( 'The API returned no sites.' );
	}

	$map      = lcs_roster_csv_entity_map();
	$rows     = array();
	$per_site = array();
	foreach ( $sites as $site ) {
		if ( empty( $site['code'] ) || ( isset( $site['siteType'] ) && 'office' === $site['siteType'] ) ) {
			continue; // The Main Office has no roster; Basic Info adds it on its own.
		}
		$code     = (string) $site['code'];
		$property = ! empty( $site['entityName'] ) ? $site['entityName'] : ( isset( $map[ $code ] ) ? $map[ $code ] : (string) $site['name'] );

		$data = lcs_roster_csv_get( '/residents?site=' . rawurlencode( $code ) . '&status=active' );
		if ( is_wp_error( $data ) ) {
			return $fail( $data->get_error_message() );
		}
		if ( ! empty( $data['truncated'] ) ) {
			return $fail( "The roster for {$code} came back truncated." );
		}
		$n = 0;
		foreach ( (array) ( $data['items'] ?? array() ) as $t ) {
			$name = isset( $t['displayName'] ) ? trim( (string) $t['displayName'] ) : '';
			if ( '' === $name ) {
				continue;
			}
			$rows[] = array( $property, trim( (string) ( $t['unit'] ?? '' ) ), $name, ! empty( $t['highAcuity'] ) ? 'Yes' : '' );
			$n++;
		}
		$per_site[ $property ] = $n;
	}

	if ( count( $rows ) < 1 ) {
		return $fail( 'The roster came back empty; kept the last good file.' );
	}
	$before = lcs_roster_csv_count_rows( $paths['file'] );
	if ( ! $force && $before > 0 && count( $rows ) < $before / 2 ) {
		return $fail( sprintf( 'The roster shrank from %d to %d rows; kept the last good file. Run a forced sync if that is real.', $before, count( $rows ) ) );
	}

	$collator = function ( $a, $b ) {
		return strcasecmp( $a[0], $b[0] ) ?: strnatcasecmp( $a[1], $b[1] ) ?: strcasecmp( $a[2], $b[2] );
	};
	usort( $rows, $collator );

	$csv = lcs_roster_csv_line( array( 'Property', 'Unit', 'Tenant', 'High Acuity' ) );
	foreach ( $rows as $r ) {
		$csv .= lcs_roster_csv_line( $r );
	}

	if ( ! wp_mkdir_p( $paths['dir'] ) ) {
		return $fail( 'Could not create ' . $paths['dir'] );
	}
	$tmp = $paths['file'] . '.tmp';
	if ( false === file_put_contents( $tmp, $csv, LOCK_EX ) || ! rename( $tmp, $paths['file'] ) ) {
		@unlink( $tmp );
		return $fail( 'Could not write ' . $paths['file'] );
	}

	ksort( $per_site );
	$status = array(
		'at'         => $status['at'],
		'ok'         => true,
		'error'      => null,
		'last_ok_at' => $status['at'],
		'rows'       => count( $rows ),
		'sites'      => $per_site,
	);
	update_option( LCS_ROSTER_CSV_STATUS, $status, false );
	return $status;
}

// ── Schedule ─────────────────────────────────────────────────────────────

add_filter(
	'cron_schedules',
	function ( $schedules ) {
		$schedules['lcs_roster_csv_10min'] = array(
			'interval' => 10 * MINUTE_IN_SECONDS,
			'display'  => 'Every 10 minutes (Lantern roster CSV)',
		);
		return $schedules;
	}
);

add_action(
	LCS_ROSTER_CSV_HOOK,
	function () {
		lcs_roster_csv_sync( false );
	}
);

add_action(
	'init',
	function () {
		if ( ! wp_next_scheduled( LCS_ROSTER_CSV_HOOK ) ) {
			wp_schedule_event( time() + 60, 'lcs_roster_csv_10min', LCS_ROSTER_CSV_HOOK );
		}
	}
);

register_deactivation_hook(
	__FILE__,
	function () {
		wp_clear_scheduled_hook( LCS_ROSTER_CSV_HOOK );
	}
);

// ── Serve the roster to forms ────────────────────────────────────────────

/** Whether this form reads the Lantern Forms roster (else the Excel-fed file). */
function lcs_roster_csv_redirect_active_for( $form_id ) {
	static $ready = null;
	$s = lcs_roster_csv_settings();
	if ( empty( $s['enabled'] ) || ! in_array( (int) $form_id, array_map( 'intval', (array) $s['form_ids'] ), true ) ) {
		return false;
	}
	if ( null === $ready ) {
		$p     = lcs_roster_csv_paths();
		$ready = is_readable( $p['file'] ) && filesize( $p['file'] ) > 40;
	}
	return $ready;
}

/** The address a form reads its roster from. */
function lcs_roster_csv_endpoint( $form_id ) {
	return set_url_scheme( admin_url( 'admin-ajax.php' ) ) . '?action=' . LCS_ROSTER_CSV_AJAX . '&form=' . (int) $form_id;
}

/**
 * What a form needs from the roster, worked out from the form itself, or null
 * if it does not use the roster at all.
 *   names  – it shows residents: a Tenant/Client Name or Room Number field, or
 *            its own code reads Tenant_List (forms 26, 35, 42).
 *   acuity – its own code reads the High Acuity column (form 26).
 * A form with only a Site Location field gets site names and nothing else.
 */
function lcs_roster_csv_form_profile( $form ) {
	if ( ! is_array( $form ) || empty( $form['id'] ) ) {
		return null;
	}
	$sites = false;
	$names = false;
	foreach ( (array) ( $form['fields'] ?? array() ) as $field ) {
		$type = is_object( $field ) ? (string) $field->type : (string) ( $field['type'] ?? '' );
		if ( 'basic_info_site_location' === $type ) {
			$sites = true;
		} elseif ( 'basic_info_tenant_client_name' === $type || 'basic_info_room_number' === $type ) {
			$names = true;
		}
	}
	$json = (string) wp_json_encode( $form );
	if ( false !== stripos( $json, 'Tenant_List' ) ) {
		$names = true;
	}
	if ( ! $sites && ! $names ) {
		return null;
	}
	return array(
		'names'  => $names,
		'acuity' => $names && false !== stripos( $json, 'acuity' ),
	);
}

/**
 * Whether the current request may read this form's slice of the roster.
 * Site names are not private, so a site-only form always may (that also keeps
 * the Metro Card and OMNY pickers working behind their password popup).
 */
function lcs_roster_csv_may_read( array $form, array $profile ) {
	if ( current_user_can( 'manage_options' ) || current_user_can( 'gform_full_access' ) || current_user_can( 'gravityforms_edit_forms' ) ) {
		return true;
	}
	if ( ( isset( $form['is_active'] ) && empty( $form['is_active'] ) ) || ! empty( $form['is_trash'] ) ) {
		return false;
	}
	if ( empty( $profile['names'] ) ) {
		return true;
	}
	if ( ! empty( $form['requireLogin'] ) && ! is_user_logged_in() ) {
		return false;
	}
	if ( class_exists( 'Lantern_GF_Password' ) && method_exists( 'Lantern_GF_Password', 'get_form_config' ) ) {
		$gate = Lantern_GF_Password::get_form_config( $form );
		if ( ! empty( $gate ) && ! Lantern_GF_Password::has_valid_unlock( (int) $form['id'] ) ) {
			return false;
		}
	}
	return true;
}

/**
 * Read a roster file and keep only what the profile allows.
 * @return string|null CSV text, or null if the file can't be read.
 */
function lcs_roster_csv_render( $file, array $profile ) {
	if ( ! is_readable( $file ) ) {
		return null;
	}
	$fh = fopen( $file, 'rb' );
	if ( ! $fh ) {
		return null;
	}
	$head = fgetcsv( $fh, 0, ',', '"', '' );
	if ( ! is_array( $head ) || array( null ) === $head ) {
		fclose( $fh );
		return null;
	}
	$head[0] = preg_replace( '/^\xEF\xBB\xBF/', '', (string) $head[0] );

	$keep = array();
	if ( empty( $profile['names'] ) ) {
		// Site names only: the first column the Basic Info script reads as the location.
		$site_headers = array( 'property', 'location', 'site', 'hall', 'building', 'location name', 'hall name', 'campus' );
		foreach ( $head as $i => $h ) {
			if ( in_array( strtolower( trim( (string) $h ) ), $site_headers, true ) ) {
				$keep[] = $i;
				break;
			}
		}
		if ( ! $keep ) {
			$keep[] = 0;
		}
	} else {
		foreach ( $head as $i => $h ) {
			if ( empty( $profile['acuity'] ) && false !== stripos( (string) $h, 'acuity' ) ) {
				continue;
			}
			$keep[] = $i;
		}
	}

	$pick = function ( array $row ) use ( $keep ) {
		$out = array();
		foreach ( $keep as $i ) {
			$out[] = isset( $row[ $i ] ) ? trim( (string) $row[ $i ] ) : '';
		}
		return $out;
	};

	$csv  = lcs_roster_csv_line( $pick( $head ) );
	$seen = array();
	while ( false !== ( $row = fgetcsv( $fh, 0, ',', '"', '' ) ) ) {
		if ( array( null ) === $row ) {
			continue; // blank line
		}
		$cells = $pick( $row );
		if ( '' === implode( '', $cells ) ) {
			continue;
		}
		if ( empty( $profile['names'] ) ) {
			$key = strtolower( implode( "\x1f", $cells ) );
			if ( isset( $seen[ $key ] ) ) {
				continue;
			}
			$seen[ $key ] = true;
		}
		$csv .= lcs_roster_csv_line( $cells );
	}
	fclose( $fh );
	return $csv;
}

/** admin-ajax.php?action=lcs_roster_csv&form=<id> — the only way a form reads the roster. */
function lcs_roster_csv_serve() {
	$form_id = isset( $_GET['form'] ) ? absint( wp_unslash( $_GET['form'] ) ) : 0;
	$form    = ( $form_id && class_exists( 'GFAPI' ) ) ? GFAPI::get_form( $form_id ) : false;
	$profile = is_array( $form ) ? lcs_roster_csv_form_profile( $form ) : null;

	nocache_headers();
	header( 'X-Robots-Tag: noindex, nofollow', true );
	header( 'X-Content-Type-Options: nosniff', true );

	if ( ! $profile || ! lcs_roster_csv_may_read( $form, $profile ) ) {
		status_header( 403 );
		header( 'Content-Type: text/plain; charset=utf-8', true );
		echo 'Not allowed.';
		exit;
	}

	$paths = lcs_roster_csv_paths();
	$csv   = lcs_roster_csv_render( lcs_roster_csv_redirect_active_for( $form_id ) ? $paths['file'] : $paths['old'], $profile );
	if ( null === $csv ) {
		status_header( 503 );
		header( 'Content-Type: text/plain; charset=utf-8', true );
		echo 'The roster is not available right now.';
		exit;
	}

	status_header( 200 );
	header( 'Content-Type: text/csv; charset=utf-8', true );
	echo $csv; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- CSV, not HTML.
	exit;
}
add_action( 'wp_ajax_' . LCS_ROSTER_CSV_AJAX, 'lcs_roster_csv_serve' );
add_action( 'wp_ajax_nopriv_' . LCS_ROSTER_CSV_AJAX, 'lcs_roster_csv_serve' );

/**
 * Point a field's markup at the endpoint instead of the file.
 *  - Whole URLs (Basic Info and CSV Dropdown data-csv-url) are swapped outright.
 *  - Scripts that join a folder and a file name (forms 26 and 35:
 *    CSV_DIR '/wp-content/uploads/CSVs' + '/' + 'Tenant_List.csv' + '?t=…')
 *    get the endpoint as their folder; the file name and cache-buster land in
 *    a "file" parameter the endpoint ignores.
 */
function lcs_roster_csv_rewrite_markup( $content, $form_id ) {
	$url     = lcs_roster_csv_endpoint( $form_id );
	$content = preg_replace(
		'#(?:https?:)?//[^\s"\'<>]+?/wp-content/uploads/CSVs/Tenant_List(?:_LanternForms)?\.csv#i',
		$url,
		$content
	);
	if ( preg_match( '#[\'"`]Tenant_List(?:_LanternForms)?\.csv[\'"`]#i', $content ) ) {
		$dir     = wp_parse_url( $url, PHP_URL_PATH ) . '?action=' . LCS_ROSTER_CSV_AJAX . '&form=' . (int) $form_id . '&file=';
		$content = preg_replace( '#([\'"`])/wp-content/uploads/CSVs/?\1#', '${1}' . $dir . '${1}', $content );
	}
	return $content;
}

add_filter(
	'gform_field_content',
	function ( $content, $field, $value, $entry_id, $form_id ) {
		if ( ! is_string( $content ) || false === stripos( $content, 'Tenant_List' ) ) {
			return $content;
		}
		return lcs_roster_csv_rewrite_markup( $content, (int) $form_id );
	},
	20,
	5
);

// ── REST (admins only) ───────────────────────────────────────────────────

function lcs_roster_csv_public_status() {
	$s     = lcs_roster_csv_settings();
	$paths = lcs_roster_csv_paths();
	$next  = wp_next_scheduled( LCS_ROSTER_CSV_HOOK );
	return array(
		'version'      => LCS_ROSTER_CSV_VERSION,
		'api_base'     => $s['api_base'],
		'api_key_set'  => '' !== $s['api_key'],
		'form_ids'     => array_map( 'intval', (array) $s['form_ids'] ),
		'enabled'      => (bool) $s['enabled'],
		'endpoint'     => set_url_scheme( admin_url( 'admin-ajax.php' ) ) . '?action=' . LCS_ROSTER_CSV_AJAX . '&form=<id>',
		'protected'    => lcs_roster_csv_is_protected( $paths['dir'] ),
		'file_exists'  => is_readable( $paths['file'] ),
		'file_rows'    => lcs_roster_csv_count_rows( $paths['file'] ),
		'file_mtime'   => is_readable( $paths['file'] ) ? gmdate( 'c', filemtime( $paths['file'] ) ) : null,
		'next_run'     => $next ? gmdate( 'c', $next ) : null,
		'last'         => get_option( LCS_ROSTER_CSV_STATUS, null ),
	);
}

add_action(
	'rest_api_init',
	function () {
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		register_rest_route(
			'lcs-roster-csv/v1',
			'/status',
			array(
				'methods'             => 'GET',
				'permission_callback' => $admin,
				'callback'            => 'lcs_roster_csv_public_status',
			)
		);
		register_rest_route(
			'lcs-roster-csv/v1',
			'/sync',
			array(
				'methods'             => 'POST',
				'permission_callback' => $admin,
				'callback'            => function ( WP_REST_Request $req ) {
					return lcs_roster_csv_sync( (bool) $req->get_param( 'force' ) );
				},
			)
		);
		register_rest_route(
			'lcs-roster-csv/v1',
			'/config',
			array(
				'methods'             => 'POST',
				'permission_callback' => $admin,
				'callback'            => function ( WP_REST_Request $req ) {
					$in = (array) $req->get_json_params();
					lcs_roster_csv_save_settings( $in );
					return lcs_roster_csv_public_status(); // never echoes the key
				},
			)
		);
	}
);

// ── Settings page (Tools → Lantern roster CSV) ───────────────────────────

add_action(
	'admin_menu',
	function () {
		add_management_page( 'Lantern roster CSV', 'Lantern roster CSV', 'manage_options', 'lcs-roster-csv', 'lcs_roster_csv_render_page' );
	}
);

add_action(
	'admin_post_lcs_roster_csv_save',
	function () {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( 'Not allowed.' );
		}
		check_admin_referer( 'lcs_roster_csv_save' );
		lcs_roster_csv_save_settings(
			array(
				'api_base' => wp_unslash( $_POST['api_base'] ?? '' ),
				'api_key'  => wp_unslash( $_POST['api_key'] ?? '' ),
				'form_ids' => wp_unslash( $_POST['form_ids'] ?? '' ),
				'enabled'  => ! empty( $_POST['enabled'] ),
			)
		);
		$msg = 'saved';
		if ( ! empty( $_POST['sync_now'] ) ) {
			$r   = lcs_roster_csv_sync( ! empty( $_POST['force'] ) );
			$msg = $r['ok'] ? 'synced' : 'syncfailed';
		}
		wp_safe_redirect( admin_url( 'tools.php?page=lcs-roster-csv&msg=' . $msg ) );
		exit;
	}
);

function lcs_roster_csv_render_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$st   = lcs_roster_csv_public_status();
	$last = is_array( $st['last'] ) ? $st['last'] : array();
	$msg  = isset( $_GET['msg'] ) ? sanitize_key( $_GET['msg'] ) : '';
	?>
	<div class="wrap">
		<h1>Lantern roster CSV</h1>
		<p>Builds <code><?php echo esc_html( LCS_ROSTER_CSV_FILE ); ?></code> from the Lantern Forms roster every 10 minutes. The forms listed below read it instead of the Excel-fed <code><?php echo esc_html( LCS_ROSTER_CSV_OLD_FILE ); ?></code>; every other form keeps the Excel list.</p>
		<p>Neither file can be downloaded by its address. Forms read the roster through <code>admin-ajax.php?action=<?php echo esc_html( LCS_ROSTER_CSV_AJAX ); ?>&amp;form=&lt;id&gt;</code>, which sends each form only the columns it uses and respects a form's password or sign-in.</p>
		<?php if ( 'saved' === $msg ) : ?>
			<div class="notice notice-success"><p>Settings saved.</p></div>
		<?php elseif ( 'synced' === $msg ) : ?>
			<div class="notice notice-success"><p>Saved and synced.</p></div>
		<?php elseif ( 'syncfailed' === $msg ) : ?>
			<div class="notice notice-error"><p>Saved, but the sync failed — see Last sync below.</p></div>
		<?php endif; ?>

		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="lcs_roster_csv_save" />
			<?php wp_nonce_field( 'lcs_roster_csv_save' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="lrc_base">API address</label></th>
					<td><input id="lrc_base" name="api_base" type="url" class="regular-text code" value="<?php echo esc_attr( $st['api_base'] ); ?>" /></td>
				</tr>
				<tr>
					<th scope="row"><label for="lrc_key">API key</label></th>
					<td>
						<input id="lrc_key" name="api_key" type="password" class="regular-text code" autocomplete="off" placeholder="<?php echo $st['api_key_set'] ? 'Saved — leave blank to keep it' : 'lrk_…'; ?>" />
						<p class="description">Make one on Lantern Forms under Admin → API keys with only the <code>roster:read</code> scope. It is never shown again here.</p>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="lrc_forms">Form IDs</label></th>
					<td>
						<input id="lrc_forms" name="form_ids" type="text" class="regular-text" value="<?php echo esc_attr( implode( ', ', $st['form_ids'] ) ); ?>" />
						<p class="description">Gravity Forms that use the Lantern Forms roster. Comma-separated.</p>
					</td>
				</tr>
				<tr>
					<th scope="row">Use it</th>
					<td><label><input name="enabled" type="checkbox" value="1" <?php checked( $st['enabled'] ); ?> /> Point those forms at the Lantern Forms roster</label></td>
				</tr>
			</table>
			<p>
				<?php submit_button( 'Save', 'primary', 'save', false ); ?>
				<?php submit_button( 'Save and sync now', 'secondary', 'sync_now', false ); ?>
				<label style="margin-left:12px"><input type="checkbox" name="force" value="1" /> Force (allow a big drop)</label>
			</p>
		</form>

		<h2>Last sync</h2>
		<table class="widefat striped" style="max-width:720px">
			<tbody>
				<tr><td>Result</td><td><?php echo empty( $last ) ? 'Not run yet' : ( ! empty( $last['ok'] ) ? '✅ OK' : '❌ ' . esc_html( (string) $last['error'] ) ); ?></td></tr>
				<tr><td>Last tried</td><td><?php echo esc_html( $last['at'] ?? '—' ); ?></td></tr>
				<tr><td>Last good</td><td><?php echo esc_html( $last['last_ok_at'] ?? '—' ); ?></td></tr>
				<tr><td>Residents in file</td><td><?php echo (int) $st['file_rows']; ?></td></tr>
				<tr><td>Next run</td><td><?php echo esc_html( $st['next_run'] ?? '—' ); ?></td></tr>
				<tr><td>File links blocked</td><td><?php echo $st['protected'] ? '✅ Yes (uploads/CSVs/.htaccess)' : '❌ No — the next sync writes the block'; ?></td></tr>
			</tbody>
		</table>
		<?php if ( ! empty( $last['sites'] ) && is_array( $last['sites'] ) ) : ?>
			<h3>Residents per site</h3>
			<table class="widefat striped" style="max-width:420px"><tbody>
				<?php foreach ( $last['sites'] as $name => $n ) : ?>
					<tr><td><?php echo esc_html( $name ); ?></td><td><?php echo (int) $n; ?></td></tr>
				<?php endforeach; ?>
			</tbody></table>
		<?php endif; ?>
	</div>
	<?php
}
