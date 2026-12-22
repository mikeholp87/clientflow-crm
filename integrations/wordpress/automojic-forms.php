<?php
/**
 * Plugin Name: Automojic Forms
 * Description: Shows Automojic CRM forms with the [automojic_form id="..."] shortcode and passes on where visitors came from, when they allow it.
 * Version: 1.0.0
 * Requires at least: 6.3
 * Requires PHP: 7.4
 * License: MIT
 * Text Domain: automojic-forms
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const AUTOMOJIC_FORMS_DEFAULT_URL = '__AUTOMOJIC_URL__';

function automojic_forms_url() {
	return untrailingslashit( get_option( 'automojic_forms_url', AUTOMOJIC_FORMS_DEFAULT_URL ) );
}

function automojic_forms_sanitize_url( $value ) {
	return untrailingslashit( esc_url_raw( trim( (string) $value ), array( 'https', 'http' ) ) );
}

add_action(
	'admin_init',
	function () {
		register_setting(
			'automojic_forms',
			'automojic_forms_url',
			array(
				'type'              => 'string',
				'sanitize_callback' => 'automojic_forms_sanitize_url',
				'default'           => AUTOMOJIC_FORMS_DEFAULT_URL,
			)
		);
	}
);

add_action(
	'admin_menu',
	function () {
		add_options_page( 'Automojic Forms', 'Automojic Forms', 'manage_options', 'automojic-forms', 'automojic_forms_settings_page' );
	}
);

function automojic_forms_settings_page() {
	?>
	<div class="wrap">
		<h1><?php echo esc_html( get_admin_page_title() ); ?></h1>
		<form action="options.php" method="post">
			<?php settings_fields( 'automojic_forms' ); ?>
			<table class="form-table" role="presentation"><tr>
				<th scope="row"><label for="automojic_forms_url">CRM address</label></th>
				<td><input type="url" class="regular-text" id="automojic_forms_url" name="automojic_forms_url" value="<?php echo esc_attr( automojic_forms_url() ); ?>" required></td>
			</tr></table>
			<p>Add a form to a page with <code>[automojic_form id="FORM_ID"]</code>. The CRM shows the id on each form.</p>
			<p>First and most recent visits are remembered only when a consent plugin that supports the WP Consent API reports marketing consent. Without one, only the page with the form is reported.</p>
			<?php submit_button(); ?>
		</form>
	</div>
	<?php
}

// Loaded on every page, because the first visit is rarely to the page with the form.
add_action(
	'wp_enqueue_scripts',
	function () {
		$url = automojic_forms_url();
		if ( ! $url ) {
			return;
		}
		wp_enqueue_script( 'automojic-forms', $url . '/embed.js', array(), null, array( 'strategy' => 'async' ) );
		wp_register_script( 'automojic-forms-consent', false, array(), '1.0.0', array( 'in_footer' => true ) );
		wp_enqueue_script( 'automojic-forms-consent' );
		wp_add_inline_script(
			'automojic-forms-consent',
			'(function(){function c(){if(window.AutomojicForms&&typeof window.wp_has_consent==="function")window.AutomojicForms.consent(window.wp_has_consent("marketing")===true);}' .
			'document.addEventListener("automojic_ready",c);document.addEventListener("wp_listen_for_consent_change",c);document.addEventListener("wp_consent_type_defined",c);document.addEventListener("DOMContentLoaded",c);c();})();'
		);
	}
);

add_shortcode(
	'automojic_form',
	function ( $atts ) {
		$atts = shortcode_atts(
			array(
				'id'    => '',
				'title' => 'Form',
			),
			$atts,
			'automojic_form'
		);
		if ( ! preg_match( '/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i', $atts['id'] ) ) {
			return current_user_can( 'edit_posts' ) ? '<p>Automojic Forms: this form id is not valid.</p>' : '';
		}
		return sprintf( '<div data-automojic-form="%s" data-title="%s"></div>', esc_attr( $atts['id'] ), esc_attr( $atts['title'] ) );
	}
);

add_filter( 'wp_consent_api_registered_' . plugin_basename( __FILE__ ), '__return_true' );
